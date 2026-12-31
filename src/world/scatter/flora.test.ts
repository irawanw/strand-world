/* flora.test.ts - the V1a placement rules (PLAN V1a's one test file), pinned on
 * synthetic ground.
 * What must never break:
 * 1. a shrub grows on DAMP GREEN gentle ground and nowhere else - dry ground, a
 *    cliff face and the beach are all exactly zero;
 * 2. the rule SATURATES BELOW 1 on the best ground there is. At 1.0 every one of
 *    the cell's `maxPerCell` candidates lands, which is a hedge, not shrubland
 *    (the number scan_bush.mjs measured: 218 shrubs per 60 m disc);
 * 3. the cells are a pure function of (seed, ix, iz), and adding the shrub kind
 *    does not move one rock PV-a placed - the kinds have separate rng streams;
 * 4. the 13-float record still carries the shrub's own sink and its crumb-floor
 *    scale, because the vertex shader reads those bytes with no per-model uniform.
 * 5. (V1b) a tree's SPECIES comes from the same query as its density, the pick
 *    always costs two rng draws, and the record's model index is
 *    `species * TREE_VARIANTS_PER_SPECIES + variant` - the renderer builds its
 *    meshes in that order, so a silent change renames every tree in the world;
 * 6. (V1c) the PALM band thresholds the true height above sea, not the warp-bent
 *    height the splat paints from: on a 0.8 m beach the two differ by tens of
 *    metres, and reading the wrong one empties the shore (see the palm block).
 * Synthetic planes and ramps only: the gate is about the RULES. The `veg_bush`,
 * `veg_grove`, `sea_shore` and `shore_fly` shots carry the visual half (groups
 * read as groups, no grid, and a boundary that lines up with the land). */
import { describe, expect, it } from 'vitest';
import { SCATTER_V1 } from '../../config/scatter';
import { TREE_SPECIES } from '../../config/scatterKinds';
import { WATER_V1 } from '../../config/water';
import {
  I_H_FULL,
  I_MODEL,
  I_SCALE,
  I_X,
  I_Z,
  INSTANCE_STRIDE,
  type CellScatter,
  type ModelSize,
  type ScatterProbe
} from './scatter';
import { queryAt, type SplatQuery } from '../materials/splat';
import { createBushScatter, createRockScatter } from './flora';
import { TREE_VARIANTS_PER_SPECIES, createTreeScatter, pickTreeSpecies, treeSuitability } from './trees';
import { createPalmScatter, palmAltitudeGate } from './palms';

/** Four shrub shapes, distinct in BOTH height and width across, so a test can tell
 * which variant a record drew from the sink and the crumb floor it carries. The
 * real sizes come from the ez-tree bake; these are the same order (0.4-1.8 m). */
const VARIANTS: ModelSize[] = [
  { heightM: 0.6, acrossM: 0.9 },
  { heightM: 1.2, acrossM: 1.6 },
  { heightM: 1.8, acrossM: 2.2 },
  { heightM: 0.4, acrossM: 0.7 }
];

const ROCKS: ModelSize[] = [
  { heightM: 0.5, acrossM: 0.9 },
  { heightM: 1.4, acrossM: 2.4 },
  { heightM: 3.0, acrossM: 4.2 }
];

function probe(height: ScatterProbe['height'], moisture: number, forest = 0): ScatterProbe {
  return { height, fields: { moistureAt: () => moisture, forestAt: () => forest }, seaLevelM: 0 };
}

/** A level bench at `y`, all three cut channels equal (the sink test wants one
 * number to compare against). */
function plane(y: number): ScatterProbe['height'] {
  return {
    heightAt: () => y,
    cutsAt: (_x, _z, out, o = 0) => {
      out[o] = y;
      out[o + 1] = y;
      out[o + 2] = y;
    }
  };
}

/** A wall: `deg` everywhere, so `slopDeg` is `deg` plus the field's own noise. */
function ramp(deg: number, base = 20): ScatterProbe['height'] {
  const k = Math.tan((deg * Math.PI) / 180);
  return {
    heightAt: (x) => base + k * x,
    cutsAt: (_x, _z, out, o = 0) => {
      out[o] = base;
      out[o + 1] = base;
      out[o + 2] = base;
    }
  };
}

const bushes = (probe: ScatterProbe) => createBushScatter(7, VARIANTS.length, VARIANTS, probe);

/** Every record of the `n x n` cells starting at (0,0), as a flat float array. */
function generate(scatter: CellScatter, n: number): Float32Array {
  const per = SCATTER_V1.bush.maxPerCell * INSTANCE_STRIDE;
  const out = new Float32Array(n * n * per);
  let count = 0;
  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      count += scatter.generateCell(ix, iz, out, count * INSTANCE_STRIDE);
    }
  }
  return out.subarray(0, count * INSTANCE_STRIDE);
}

describe('the shrub rule', () => {
  it('grows on damp green ground and not on dry ground', () => {
    // The same bench, only the wetness field moved: moisture 0.2 is under
    // `moistureLo`, so the gate is exactly zero, while 0.5 is inside the ramp.
    const wet = bushes(probe(plane(20), 0.5));
    const dry = bushes(probe(plane(20), 0.2));
    expect(generate(wet, 8).length).toBeGreaterThan(0);
    expect(generate(dry, 8).length).toBe(0);
    expect(dry.densityAt(1234, -777)).toBe(0);
  });

  it('rises with the wetness field', () => {
    // One point, two wetnesses: the gate must be monotone, or a valley drier than
    // the ridge would grow the thicker thicket.
    const x = 251;
    const z = -88;
    const low = bushes(probe(plane(20), 0.4)).densityAt(x, z);
    const high = bushes(probe(plane(20), 0.75)).densityAt(x, z);
    expect(high).toBeGreaterThan(low);
    expect(low).toBeGreaterThan(0);
  });

  it('never grows on a cliff face', () => {
    // 30 deg is past both `slopeCapDeg` (the rule) and `slopeMaxDeg` (the shared
    // reject): a 1.8 m shrub on a wall is the "floating bush" bug, not vegetation.
    const wall = bushes(probe(ramp(30), 0.8));
    expect(wall.densityAt(40, 40)).toBe(0);
    expect(generate(wall, 6).length).toBe(0);
  });

  it('never grows on the beach', () => {
    // The shore ramp is the shared gate (R1d): everything under `vegFootM` above
    // sea level is zero, so no shrub sits on the sand the sea walks on.
    const beach = bushes(probe(plane(WATER_V1.shore.vegFootM * 0.5), 0.9));
    expect(beach.densityAt(10, 10)).toBe(0);
    expect(generate(beach, 6).length).toBe(0);
    // and it does come back above the ramp, so this is a gate and not a broken kind
    const upland = bushes(probe(plane(WATER_V1.shore.vegTopM * 2), 0.9));
    expect(upland.densityAt(10, 10)).toBeGreaterThan(0);
  });

  it('saturates below 1, so a group core is shrubland and not a hedge', () => {
    // Best ground the kind can find: pure grass, full moisture, flat. The old
    // affinities (1.0 / 0.7) returned 1.0 here, which lands every candidate in the
    // cell (0.047 shrubs/m^2, mean spacing 7 m). Keep the headroom.
    let max = 0;
    const s = bushes(probe(plane(20), 1));
    for (let x = 0; x < 600; x += 10) {
      for (let z = 0; z < 600; z += 10) max = Math.max(max, s.densityAt(x, z));
    }
    expect(max).toBeGreaterThan(0.1);
    expect(max).toBeLessThan(0.7);
  });

  it('is the clump field between floor and floor + gain', () => {
    const c = SCATTER_V1.bush;
    const s = bushes(probe(plane(20), 0.8));
    let min = Infinity;
    let max = -Infinity;
    for (let x = 0; x < 900; x += 15) {
      for (let z = 0; z < 900; z += 15) {
        const m = s.clusterMask(x, z);
        min = Math.min(min, m);
        max = Math.max(max, m);
      }
    }
    expect(min).toBeGreaterThanOrEqual(c.clusterFloor - 1e-6);
    expect(max).toBeLessThanOrEqual(c.clusterFloor + c.clusterGain + 1e-6);
    // A mask that never moves is a lawn; the span is what makes it groups.
    expect(max - min).toBeGreaterThan(0.5 * c.clusterGain);
  });
});

describe('the shrub cells', () => {
  it('depend on (seed, ix, iz) alone', () => {
    const p = probe(plane(20), 0.6);
    const a = generate(createBushScatter(7, VARIANTS.length, VARIANTS, p), 5);
    const b = generate(createBushScatter(7, VARIANTS.length, VARIANTS, p), 5);
    expect(Array.from(a)).toEqual(Array.from(b));
    const other = generate(createBushScatter(8, VARIANTS.length, VARIANTS, p), 5);
    expect(Array.from(other)).not.toEqual(Array.from(a));
  });

  it('does not move one rock that PV-a already placed', () => {
    // The kinds read separate rng streams (`scatter.rock` / `scatter.bush`), so a
    // shrub knob can never re-roll a boulder. Scree, not the bench: the rock rule
    // is a scree gate, and on flat ground it correctly grows nothing, which would
    // make the comparison vacuous. If this fails, the PV-a rock shots are no longer
    // comparable and the rock gate has to be re-reviewed.
    const p = probe(ramp(28), 0.5);
    const rockCfg = SCATTER_V1.rock;
    const before = generate(createRockScatter(7, ROCKS.length, ROCKS, p, rockCfg), 5);
    const bush = SCATTER_V1.bush;
    const saved = { cellM: bush.cellM, maxPerCell: bush.maxPerCell, wavelength: bush.clusterWavelengthM };
    bush.cellM = 13;
    bush.maxPerCell = 8;
    bush.clusterWavelengthM = 77;
    const after = generate(createRockScatter(7, ROCKS.length, ROCKS, p, rockCfg), 5);
    Object.assign(bush, saved);
    expect(before.length).toBeGreaterThan(0);
    expect(Array.from(after)).toEqual(Array.from(before));
  });

  it('holds at most maxPerCell records, each inside its own cell', () => {
    const s = bushes(probe(plane(20), 0.8));
    const cellM = SCATTER_V1.bush.cellM;
    const out = new Float32Array(SCATTER_V1.bush.maxPerCell * INSTANCE_STRIDE);
    let seen = 0;
    for (let ix = 0; ix < 6; ix++) {
      for (let iz = 0; iz < 6; iz++) {
        const n = s.generateCell(ix, iz, out, 0);
        expect(n).toBeLessThanOrEqual(SCATTER_V1.bush.maxPerCell);
        seen += n;
        for (let i = 0; i < n; i++) {
          const o = i * INSTANCE_STRIDE;
          expect(out[o + I_X]!).toBeGreaterThanOrEqual(ix * cellM);
          expect(out[o + I_X]!).toBeLessThan((ix + 1) * cellM);
          expect(out[o + I_Z]!).toBeGreaterThanOrEqual(iz * cellM);
          expect(out[o + I_Z]!).toBeLessThan((iz + 1) * cellM);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('sinks a fraction of its OWN height and never under the crumb floor', () => {
    // The vertex shader has no per-variant uniform: the record must already carry
    // both the drawn scale (floor at `minAcrossM` for that variant's width) and the
    // base height (the cut channels minus `sinkFrac` x its own height x scale).
    const c = SCATTER_V1.bush;
    const y = 40;
    const out = generate(bushes(probe(plane(y), 0.9)), 6);
    expect(out.length).toBeGreaterThan(0);
    for (let i = 0; i < out.length / INSTANCE_STRIDE; i++) {
      const o = i * INSTANCE_STRIDE;
      const scale = out[o + I_SCALE]!;
      const size = VARIANTS[out[o + I_MODEL]!]!;
      expect(scale).toBeGreaterThanOrEqual(c.minAcrossM / size.acrossM - 1e-6);
      expect(out[o + I_H_FULL]!).toBeCloseTo(y - c.sinkFrac * size.heightM * scale, 5);
    }
  });
});

/* ------------------------------------------------------------------ trees (V1b)
 * The species rule is the new part of the tree story: one `SplatQuery` decides
 * both whether a tree stands there and WHICH species it is. These pin the gates
 * (altitude, wetness, shelter), the fixed two-draw pick, and the fact that the
 * record's model index really is `species * TREE_VARIANTS_PER_SPECIES + variant`
 * - the renderer builds its meshes in that order, so a silent change here renames
 * every tree in the world. */
describe('the tree species rule', () => {
  const T = SCATTER_V1.treeSpecies;
  const line = SCATTER_V1.treelineM;

  /** A splat query with everything neutral, plus what the test moves. */
  const q = (over: Partial<SplatQuery> = {}): SplatQuery => ({
    slopeDeg: 8,
    heightM: 100,
    curvature: -0.3,
    moisture: 0.6,
    forest: 0.3,
    ...over
  });

  it('puts all three species on moist, low, sheltered ground', () => {
    const s = treeSuitability(q());
    expect(s.shares).toHaveLength(TREE_SPECIES.length);
    expect(s.shares.every((v) => v > 0)).toBe(true);
    // The bands say birch owns the WET floor and broadleaf the drier sheltered bench,
    // so the ORDER of those two shares has to flip with the wetness field - that flip
    // is what draws a species boundary on the land instead of one uniform stand.
    expect(treeSuitability(q({ moisture: 0.75 })).shares[0]!).toBeGreaterThan(
      treeSuitability(q({ moisture: 0.75 })).shares[2]!
    );
    expect(treeSuitability(q({ moisture: 0.45 })).shares[2]!).toBeGreaterThan(
      treeSuitability(q({ moisture: 0.45 })).shares[0]!
    );
  });

  it('ends each species at its own treeline, highest for pine', () => {
    // birch's line is 60 m below `treelineM`: at that height its share is 0 while
    // pine's (line + 60) is still full, which is the "pine climbs above the birch
    // band" rule the shot review depends on.
    expect(treeSuitability(q({ heightM: line + 40 })).shares[0]).toBe(0);
    expect(treeSuitability(q({ heightM: line + 40 })).shares[1]).toBeGreaterThan(0);
    // broadleaf's own line is 140 m below `treelineM`, ramped over 80: well under it
    // it is in full possession of the sheltered low ground.
    expect(treeSuitability(q({ heightM: line - 260 })).shares[2]).toBeGreaterThan(0);
    // Above the highest line nothing grows at all, so the tree density is exactly 0.
    expect(treeSuitability(q({ heightM: line + 400 })).total).toBe(0);
  });

  it('grows nothing on bone-dry ground, whatever the altitude', () => {
    expect(treeSuitability(q({ moisture: 0.05 })).total).toBe(0);
    // pine tolerates the driest of the three, so it is the last to drop out.
    expect(treeSuitability(q({ moisture: T.pine.moistureLo - 0.01 })).total).toBe(0);
    expect(treeSuitability(q({ moisture: T.pine.moistureLo + 0.01 })).shares[1]).toBeGreaterThan(0);
  });

  it('keeps broadleaf off a crest without cutting a contour there', () => {
    const crest = treeSuitability(q({ curvature: T.broadleaf.curvatureMax + 0.4 }));
    expect(crest.shares[2]).toBe(0);
    // The other two take exposed ground, so the density survives the crest.
    expect(crest.total).toBeGreaterThan(0);
    // RAMP, not step: a hair over the bound is not the same as well over it. A hard
    // reject would draw an iso-curvature line on the land.
    const justOver = treeSuitability(q({ curvature: T.broadleaf.curvatureMax + 0.02 }));
    expect(justOver.shares[2]!).toBeGreaterThan(0);
    expect(justOver.shares[2]!).toBeLessThan(treeSuitability(q()).shares[2]!);
  });

  it('spends two draws per candidate, even when nothing qualifies', () => {
    // The record sequence per candidate is the world: a pick that drew a different
    // number of times per place would re-roll a whole grove when a band moved.
    let draws = 0;
    const rng = () => {
      draws += 1;
      return 0.5;
    };
    expect(pickTreeSpecies(q(), rng)).toBeGreaterThanOrEqual(0);
    expect(draws).toBe(2);
    draws = 0;
    expect(pickTreeSpecies(q({ heightM: line + 400 }), rng)).toBe(-1);
    expect(draws).toBe(2);
  });

  it('maps the two draws to species, then to a variant inside it', () => {
    // The shares are cumulative weights, so the ends of the interval land in the
    // first and last species that qualify - and the second draw picks the mesh.
    expect(pickTreeSpecies(q(), () => 0)).toBe(0);
    expect(pickTreeSpecies(q(), () => 0.9999)).toBe(
      (TREE_SPECIES.length - 1) * TREE_VARIANTS_PER_SPECIES + (TREE_VARIANTS_PER_SPECIES - 1)
    );
    // Only pine qualifies up there, so every draw must return one of its meshes.
    const high = q({ heightM: line + 40 });
    for (const v of [0, 0.3, 0.5, 0.9]) {
      const m = pickTreeSpecies(high, () => v);
      expect(Math.floor(m / TREE_VARIANTS_PER_SPECIES)).toBe(1);
      expect(m).toBeLessThan(TREE_SPECIES.length * TREE_VARIANTS_PER_SPECIES);
    }
  });
});

describe('the tree cells', () => {
  const TREES: ModelSize[] = [
    { heightM: 7.6, acrossM: 3.4 },
    { heightM: 6.8, acrossM: 3.9 },
    { heightM: 15.2, acrossM: 6.4 },
    { heightM: 16.4, acrossM: 7.1 },
    { heightM: 9.8, acrossM: 10.6 },
    { heightM: 9.1, acrossM: 11.2 }
  ];
  const trees = (p: ScatterProbe) => createTreeScatter(7, TREES.length, TREES, p);

  /** Every record of the `n x n` cells starting at (0, 0). */
  function generateTrees(s: ReturnType<typeof trees>, n: number): Float32Array {
    const per = SCATTER_V1.tree.maxPerCell * INSTANCE_STRIDE;
    const out = new Float32Array(n * n * per);
    let count = 0;
    for (let ix = 0; ix < n; ix++) {
      for (let iz = 0; iz < n; iz++) count += s.generateCell(ix, iz, out, count * INSTANCE_STRIDE);
    }
    return out.subarray(0, count * INSTANCE_STRIDE);
  }

  it('depend on (seed, ix, iz) alone', () => {
    const p = probe(plane(200), 0.65);
    const a = Array.from(generateTrees(trees(p), 6));
    expect(a.length).toBeGreaterThan(0);
    expect(Array.from(generateTrees(trees(p), 6))).toEqual(a);
    expect(Array.from(generateTrees(createTreeScatter(8, TREES.length, TREES, p), 6))).not.toEqual(a);
  });

  it('does not move when a shrub knob moves', () => {
    // Separate rng stream AND its own grove field: the V1a shrub tuning must not be
    // able to re-roll or re-group a tree, or the grove shots stop being comparable.
    const p = probe(plane(200), 0.65);
    const before = Array.from(generateTrees(trees(p), 6));
    const b = SCATTER_V1.bush;
    const saved = { cellM: b.cellM, maxPerCell: b.maxPerCell, wavelength: b.clusterWavelengthM };
    b.cellM = 11;
    b.maxPerCell = 9;
    b.clusterWavelengthM = 63;
    expect(Array.from(generateTrees(trees(p), 6))).toEqual(before);
    Object.assign(b, saved);
  });

  it('stands on nothing: no trees above the treeline, none under the sea', () => {
    // The density gate has to reach the CELLS, not just the suitability number -
    // a tree floating over the fjord is the artifact this rule exists to stop.
    expect(generateTrees(trees(probe(plane(SCATTER_V1.treelineM + 400), 0.8)), 6).length).toBe(0);
    expect(generateTrees(trees(probe(plane(0), 0.8)), 6).length).toBe(0);
    // and the same ground one gate-width lower does grow, so both asserts above are
    // about the gate rather than about a rule that never fires.
    expect(generateTrees(trees(probe(plane(200), 0.65)), 6).length).toBeGreaterThan(0);
  });

  it('plants only species the ground qualifies for', () => {
    // The renderer reads the model index as `species * per + variant` straight off
    // the record, so this is the one place that proves a species boundary reaches the
    // mesh. Moisture 0.33 is inside the KIND's wetness floor (0.28) but under birch's
    // (0.42) and broadleaf's (0.38), so pine alone roots here and every record must
    // be one of its two meshes. (The altitude gate cannot be tested this way: the
    // material table turns the ground above 440 m to scree/snow, which kills the
    // density before any species band is reached - the suitability test above pins
    // the treeline instead.)
    const out = generateTrees(trees(probe(plane(200), 0.33)), 16);
    expect(out.length).toBeGreaterThan(0);
    for (let i = 0; i < out.length / INSTANCE_STRIDE; i++) {
      const m = out[i * INSTANCE_STRIDE + I_MODEL]!;
      expect(Math.floor(m / TREE_VARIANTS_PER_SPECIES)).toBe(1);
    }
  });
});

/* ---------------------------------------------------------------- palms (V1c) */

/** Two palm shapes; the rule tests only read their size. */
const PALMS: ModelSize[] = [
  { heightM: 6.65, acrossM: 5.5 },
  { heightM: 5.35, acrossM: 6.6 }
];

const palms = (p: ScatterProbe) => createPalmScatter(7, PALMS.length, PALMS, p);

function generatePalms(scatter: CellScatter, n: number): Float32Array {
  const per = SCATTER_V1.palm.maxPerCell * INSTANCE_STRIDE;
  const out = new Float32Array(n * n * per);
  let count = 0;
  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      count += scatter.generateCell(ix, iz, out, count * INSTANCE_STRIDE);
    }
  }
  return out.subarray(0, count * INSTANCE_STRIDE);
}

describe('the palm band (V1c)', () => {
  it('runs from the wash line to the end of the coast', () => {
    expect(palmAltitudeGate(0.05)).toBe(0);
    expect(palmAltitudeGate(SCATTER_V1.palmAltMinM + SCATTER_V1.palmAltRampM)).toBeCloseTo(1, 5);
    expect(palmAltitudeGate(SCATTER_V1.palmAltMaxM + SCATTER_V1.palmAltRampM)).toBe(0);
  });

  it('thresholds the TRUE height, not the warp-bent one the splat paints from', () => {
    // `queryAt` adds warpQuery's perturbation (SPLAT_V1.warp.heightM 30 m plus the
    // 4 m fray) to the height every rule sees, so on a 0.8 m beach `q.heightM` is
    // tens of metres off. The shared shore gate reads `heightAt - seaLevelM` for
    // exactly that reason; the palm band has to read the same number, or the stand
    // jumps inland and the beach stays bare - which is what the first V1c shots of
    // `sea_shore` / `shore_fly` showed (no palm within 80 m of the water).
    const height = plane(0.8);
    const p = probe(height, 0.5);
    const scatter = palms(p);
    let underBand = 0;
    let grownOnIt = 0;
    for (let ix = 0; ix < 24; ix++) {
      for (let iz = 0; iz < 24; iz++) {
        const x = (ix + 0.5) * SCATTER_V1.palm.cellM;
        const z = (iz + 0.5) * SCATTER_V1.palm.cellM;
        if (queryAt(height, p.fields, x, z).heightM >= SCATTER_V1.palmAltMinM) continue;
        underBand++;
        if (scatter.densityAt(x, z) > 0) grownOnIt++;
      }
    }
    // the premise: the warp really does read this dry beach as under the band...
    expect(underBand).toBeGreaterThan(0);
    // ...and palms still grow there (the old gate returned 0 on every one of them).
    expect(grownOnIt).toBeGreaterThan(0);
  });

  it('stands in the wash: no palms below the shore foot', () => {
    expect(generatePalms(palms(probe(plane(0.05), 0.5)), 8).length).toBe(0);
    // the same ground a gate-width up does grow, so the assert above is about the
    // gate and not about a rule that never fires.
    expect(generatePalms(palms(probe(plane(3), 0.5)), 8).length).toBeGreaterThan(0);
  });
});
