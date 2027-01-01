/* world/scatter/dandelion.ts - the dandelion placement
 * field: PURE data (no three.js), deterministic per (seed, cell), unit-tested.
 *
 * One clump cell (2 m square) answers two questions:
 *   1. `dandelionDensityAt` - SHOULD a clump grow here (meadow splat, canopy
 *      retreat, slope, dry field). This is a RULE: forest_floor carries 0 and
 *      slope > 25 deg carries 0, by construction, not by luck.
 *   2. `dandelionPlants` - WHERE exactly the 3-12 plants of the clump stand
 *      (offsets, yaw, form sizes). Same seed + cell -> same plants, always
 *      (AGENTS.md determinism rule: rngStream, never Math.random).
 *
 * Inputs: SplatQuery + splatWeights from world/materials/splat (the SAME probe
 * the ground paints with, so the plant cannot disagree with the painted
 * surface), and the cell's integer coordinates.
 * Outputs: a plain plant record array for the renderer to instance.
 *
 * Invariants:
 * - density 0 outside meadow-ish ground (forest canopy >= forestTop, slope >=
 *   slopeMaxDeg, all-sand, dry field all zero it);
 * - plant count per clump within rule.clumpPlants; offsets within
 *   rule.clumpRadiusM of the clump centre;
 * - the sequence per cell is seeded ONLY by (seed, 'dandelion', cellX, cellZ)
 *   - camera, quality and frame never enter it.
 * How to change safely: any rule change must keep the unit tests' forest and
 * slope rejections true (they are the gate). */
import { clamp, lerp, smoothstep } from '../../core/math';
import { rngStream } from '../../core/rng';
import { roleOf } from '../materials/realRows';
import { FORBS_V1 } from '../../config/forbs';
import { clumpGaussian, pickFlowerSpecies } from './flowerField';
import type { FlowerComposition } from '../../config/flowerComposition';
import type { SplatQuery } from '../materials/splat';

/** Species ids, fixed order: forb.frag branches on exactly these values.
 * 4 grassPlume (R2 CP2.7) is the headless species - no near-head mesh, its
 * head is two crossed textured cards in `headPart`. */
export type ForbSpecies = 0 | 1 | 2 | 3 | 4;

/** The species names in ForbSpecies order: the record stores the id, every
 * table (the composition's and the form table's) is keyed by name. */
export const FORB_SPECIES_NAMES = ['dandelion', 'daisy', 'yarrow', 'poppy', 'grassPlume'] as const;

/** One forb plant: ground position + the form the vertex shader builds.
 * All metres/radians; `jit` is the per-plant colour jitter (-1..1). */
export interface ForbPlant {
  x: number;
  z: number;
  /** rosette yaw (leaves fan from here) */
  yaw: number;
  leafN: number;
  leafLen: number;
  stemN: number;
  stemH: number;
  /* ( the old `lean`/`leanYaw` fields are gone - the shader
   * derives lean per stem from the species table + aSeed hash, so the CPU
   * copy was dead. The two rng() DRAWS stay (fixed stream = fixed world).) */
  headD: number;
  /** per-plant colour jitter (-1..1) */
  jit: number;
  /** (docs/C1V2_FLOWERS.md 2.2): 0 dandelion, 1 oxeye daisy, 2 yarrow.
   * ONE value per clump - a clump is one species, chosen once per cell. */
  species: ForbSpecies;
}

/** The rule's answer at one place, 0..1 (mirrors densityAtQuery's shape in
 * world/scatter/grass.ts: one weighted splat sum, then the continuous gates).
 * Every gate is a smoothstep, never a hard cut: a hard cut is an iso-contour
 * drawn on the map (the no-pop rule, docs/G4_NEAR_GROUND.md). */
export function forbDensityAt(
  q: Pick<SplatQuery, 'slopeDeg' | 'forest' | 'moisture' | 'vegMoisture' | 'sand'>,
  weights: readonly { layer: number; weight: number }[],
  cfg = FORBS_V1
): number {
  const r = cfg.rule;
  let d = 0;
  for (const w of weights) {
    const id = roleOf(w.layer); // RL3.1b: role, not id
    d += w.weight * (r.densityByLayer[id as keyof typeof r.densityByLayer] ?? 0);
  }
  // canopy retreat. The splat
  // weight alone cannot express it: under a canopy the splat still blends
  // grass_ground in (the A2 probe), so the rule reads the CANOPY FIELD too -
  // same input the moss bias proxy uses in grass.vert.
  d *= (1 - smoothstep(r.forestFoot, r.forestTop, q.forest)) * (1 - (q.sand ?? 0));
  // slope: full below slopeRampDeg, gone at slopeMaxDeg.
  d *= 1 - smoothstep(r.slopeRampDeg, r.slopeMaxDeg, q.slopeDeg);
  // dry field: a dry meadow thins clumps (the sward's dry palette, same idea).
  d *= 1 - r.dryThin * (1 - (q.vegMoisture ?? q.moisture)); // vegetation wetness, see fields.ts
  return clamp(d, 0, 1);
}

/** The composition arm (docs/G10_FLOWERS.md F1): the cell's three species
 * weights and the composition numbers. Absent, or `cfg.enabled === false`, the
 * clump is the OLD fixed-share draw, byte-identical to the shipped world. */
export interface ForbComposition {
  readonly weights: readonly [number, number, number, number, number];
  readonly cfg: FlowerComposition;
}

/** The clump hit and its species, drawn in the FIXED order hit, n, species.
 * With a live composition the MAP decides both: `pickFlowerSpecies` rolls once
 * inside the summed weights, so the mix is the map's, never a fixed share
 * (docs/G10_FLOWERS.md "The rule"). Without one it is the old density x
 * clumpRate roll and the fixed shares. Null = this cell hosts nothing. */
function clumpHit(
  rng: () => number,
  seed: number,
  cellX: number,
  cellZ: number,
  density: number,
  cfg: typeof FORBS_V1,
  comp?: ForbComposition
): { species: ForbSpecies; n: number; sigmaM: number } | null {
  if (comp !== undefined && comp.cfg.enabled) {
    const cc = comp.cfg;
    const pick = pickFlowerSpecies(seed, cellX, cellZ, comp.weights, cc);
    if (pick === -1) return null;
    const cs = cc.species[FORB_SPECIES_NAMES[pick] ?? 'yarrow'];
    /* the clump size comes from the species' own row, and the plants sit
     * Gaussian around the centre (Thomas 1957 shape) instead of a uniform disc. */
    return {
      species: pick,
      n: Math.round(lerp(cs.clumpPlants[0], cs.clumpPlants[1], rng())),
      sigmaM: cs.clumpSigmaM
    };
  }
  // the clump draw: a cell hosts a clump with probability density x clumpRate
  if (rng() >= density * cfg.rule.clumpRate) return null;
  const n = Math.round(lerp(cfg.rule.clumpPlants[0], cfg.rule.clumpPlants[1], rng()));
  /* 2.2: ONE species per clump, drawn from the SAME stream right after the
   * clump hit - never Math.random (AGENTS.md determinism). */
  const sp = cfg.species;
  const roll = rng();
  return {
    species: roll < sp.share.dandelion ? 0 : roll < sp.share.dandelion + sp.share.daisy ? 1 : 2,
    n,
    sigmaM: 0
  };
}

/** The clump of one cell: [] when the draw misses or density is 0. The draw
 * order is FIXED (centre first, then plant 0..n) - the sequence is the world.
 * With a composition the clump hit and the species come from the MAP (one
 * rngStream draw in flowerField), so this stream starts at `n`. */
export function forbPlants(
  seed: number,
  cellX: number,
  cellZ: number,
  cellM: number,
  density: number,
  cfg = FORBS_V1,
  comp?: ForbComposition
): ForbPlant[] {
  if (density <= 0) return [];
  const r = cfg.rule;
  const rng = rngStream(seed, 'dandelion', cellX, cellZ);
  const sp = cfg.species;
  const hit = clumpHit(rng, seed, cellX, cellZ, density, cfg, comp);
  if (hit === null) return [];
  const { species, n, sigmaM } = hit;
  /* species 3 (poppy) deliberately wears the yarrow's FORM table; 4 (grassPlume,
   * CP2.7) has its own row - the stalk heights come from config/grass/plume.ts. */
  const tbl =
    species === 0 ? sp.dandelion : species === 1 ? sp.daisy :
    species === 2 ? sp.yarrow : species === 3 ? sp.yarrow : sp.grassPlume;
  // the clump centre stays inside the cell by the clump radius, so a clump
  // never spills across two cells (a plant drawn by cell A and culled by cell
  // B would blink when the window edge crosses it).
  const margin = cellM / 2 - r.clumpRadiusM;
  const cx = (rng() * 2 - 1) * margin;
  const cz = (rng() * 2 - 1) * margin;
  const out: ForbPlant[] = [];
  for (let i = 0; i < n; i++) {
    let px: number;
    let pz: number;
    if (sigmaM > 0) {
      /* a real cluster process: the plants sit Gaussian around the centre
       * (Thomas 1957 shape), clamped to the clump radius so a plant never
       * spills into the next cell and blinks at the window edge. */
      const off = clumpGaussian(rng, sigmaM, r.clumpRadiusM);
      px = cx + off[0];
      pz = cz + off[1];
    } else {
      const a = rng() * Math.PI * 2;
      const rad = r.clumpRadiusM * Math.sqrt(rng()); // area-uniform inside the clump
      px = cx + Math.cos(a) * rad;
      pz = cz + Math.sin(a) * rad;
    }
    /* no etiolation - the stem is the SPEC height and
     * the sward gets SHORT under a rosette (forbSystem's uForbMask ->
     * grass.vert): short grass around the flower, not tall forb, per ref 06.
     * every size comes from the clump's species table, not the shared
     * plant block. */
    const stemH = lerp(tbl.stemHeightM[0], tbl.stemHeightM[1], rng());
    /* Draws are hoisted to statements so the FIXED order survives the S5
     * cut of lean/leanYaw (the sequence IS the world - same seed, same
     * meadow, same shots). The two dummy draws sit where the old fields
     * drew, between stemN and headD. */
    const yaw = rng() * Math.PI * 2;
    const leafN = Math.round(lerp(tbl.leaves[0], tbl.leaves[1], rng()));
    const leafLen = lerp(tbl.leafLenM[0], tbl.leafLenM[1], rng());
    const stemN = Math.round(lerp(tbl.stems[0], tbl.stems[1], rng()));
    rng();
    rng();
    const headD = lerp(tbl.headDiamM[0], tbl.headDiamM[1], rng());
    const jit = rng() * 2 - 1;
    out.push({ x: px, z: pz, yaw, leafN, leafLen, stemN, stemH, headD, species, jit });
  }
  return out;
}
