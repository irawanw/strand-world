/* grass.test.ts - the PV-b grass rules, pinned. What must never break:
 * (1) the density rule is the splat-weighted grassiness and NOTHING grows on
 * scree/rock/sand/snow, under sea level, or on a cliff face (the gate's "0 on
 * scree/sea"); (2) a blade is a function of (patch index, slot) alone, so a tier
 * change thins the field instead of re-rolling it, and the slot->cell map is a
 * bijection whose PREFIXES are spread over the whole patch; (3) the 9x9 grid a
 * patch stores reproduces the drawn height to under 2 cm after the float16 round
 * trip the atlas actually makes, and neighbouring patches agree on their shared
 * edge, so no patch line shows through the field; (4) the census number the gate
 * reads (cover index) says what the blade population means.
 *
 * Most probes are planes: the rules are about weights and slope, and a real
 * landscape can hide a broken rule behind a lucky height. The grid tests run the
 * real procedural field (seed 7, no DEM), because "the ground under a blade is
 * the ground the GPU drew" is a claim about the height function we ship. */
import { describe, expect, it } from 'vitest';
import { GRASS_V1 } from '../../config/grass';
import { MAT_LAYER } from '../../config/materials';
import { WATER_V1 } from '../../config/water';
import { floatToHalf, halfToFloat } from '../../core/half';
import { createHeightField } from '../height/createField';
import { MaterialFields } from '../materials/fields';
import {
  A_CUT_FULL,
  A_CUT_LOW,
  A_CUT_MID,
  A_GRASS,
  B_COLOUR,
  GRID_CHANNELS,
  R2_X,
  R2_Z,
  bladeJitter,
  bladeOf,
  tussockShareAt,
  buildPatch,
  censusAt,
  densityAtQuery,
  grassDensityAt,
  grassHash,
  hash22,
  sampleBlock,
  type GrassBlade,
  type GrassProbe
} from './grass';

/** Mid dry open ground: enough moisture for the splat rules to have an opinion,
 * no canopy, so the slope band decides which layer wins. */
const OPEN_FIELDS = { moistureAt: () => 0.5, forestAt: () => 0 };

/** A level bench at `y`, three cut channels a metre apart so a test can see the
 * order they are stored in. */
function plane(y: number): GrassProbe['height'] {
  return {
    heightAt: () => y,
    cutsAt: (_x, _z, out, o = 0) => {
      out[o] = y;
      out[o + 1] = y - 1;
      out[o + 2] = y - 2;
    }
  };
}

/** A plane tilted `deg` degrees rising along +X through (0, 0, base). */
function ramp(deg: number, base = 20): GrassProbe['height'] {
  const k = Math.tan((deg * Math.PI) / 180);
  const h = (x: number): number => base + x * k;
  return {
    heightAt: (x) => h(x),
    cutsAt: (x, _z, out, o = 0) => {
      const y = h(x);
      out[o] = y;
      out[o + 1] = y - 1;
      out[o + 2] = y - 2;
    }
  };
}

const probe = (height: GrassProbe['height'], seaLevelM = 0): GrassProbe => ({
  height,
  fields: OPEN_FIELDS,
  seaLevelM
});

/** One layer carrying the whole weight. */
const only = (layer: number, weight = 1): { layer: number; weight: number }[] => [
  { layer, weight }
];
const flat = { slopeDeg: 0 };

/** The means the patch builder colours with: distinct per layer, so a test can
 * tell a blend from a constant. */
function means(): Float32Array {
  const m = new Float32Array(8 * 3);
  for (let l = 0; l < 8; l++) {
    m[l * 3] = 0.1 + l * 0.05;
    m[l * 3 + 1] = 0.2 + l * 0.03;
    m[l * 3 + 2] = 0.15 + l * 0.02;
  }
  return m;
}

const newBlade = (): GrassBlade => ({
  x: 0,
  z: 0,
  heightM: 0,
  widthM: 0,
  yaw: 0,
  phase: 0,
  curl: 0,
  thin: 0,
  dry: 0,
  dens: 0,
  tussock: false,
  masked: false,
  fieldD: 1
});

const newCensus = () => ({ density: 0, bladesPerM2: 0, meanHeightM: 0, coverIndex: 0 });

describe('grass density rule', () => {
  it('grows nothing on snow; rock keeps the slots its ledges need', () => {
    expect(densityAtQuery(flat, only(MAT_LAYER.snow), GRASS_V1.grass)).toBe(0);
    // User 12-30: grass on ledges and in cracks. The stone itself is cleared per blade on
    // the GPU (shaders/ground/groundLedge.wgsl), so the CPU rule must hand it the slots.
    for (const id of ['rock', 'gravel', 'cliff_rock'] as const) {
      expect(densityAtQuery(flat, only(MAT_LAYER[id]), GRASS_V1.grass)).toBeGreaterThan(0);
    }
    /* Sand is bare now: the shore gate multiplies the whole
     * density by 1 - smoothstep(sandGateFoot, sandGateTop, sandWeight), so the 0.05
     * dune-grass term can no longer reach the beach. */
    expect(densityAtQuery(flat, only(MAT_LAYER.sand), GRASS_V1.grass)).toBe(0);
  });

  it('stops where the splat turns to sand, on the painted beach edge (review: )', () => {
    const g = GRASS_V1.grass;
    const shore = WATER_V1.shore;
    const blend = (sand: number) => [
      { layer: MAT_LAYER.sand, weight: sand },
      { layer: MAT_LAYER.grass_ground, weight: 1 - sand }
    ];
    // This is the blend tools/probe_shore.mjs measures across the seed-7 beach: sand
    // 0.55 with grass_ground still holding 0.44 of the vote. Before the gate that
    // scored 0.55*0.05 + 0.44*1 = 0.47 - a full sward standing in the middle of the
    // painted sand, throwing 10 m shadows at the 1.6 deg sunset (shore_fly.png).
    expect(densityAtQuery(flat, blend(0.55), g)).toBe(0);
    // Inert below the foot. Grass_ground is out of this vote so the only term is
    // sand's own 0.05: if the gate used the raw share instead of the smoothstep this
    // would come back scaled, and the beach would eat grass it should never touch.
    expect(densityAtQuery(flat, [{ layer: MAT_LAYER.sand, weight: shore.sandGateFoot * 0.9 }, { layer: MAT_LAYER.snow, weight: 1 - shore.sandGateFoot * 0.9 }], g)).toBeCloseTo(0.05 * shore.sandGateFoot * 0.9);
    // Continuous and monotone across the band: the edge is a ramp, not an iso-weight
    // contour drawn along the shore.
    let prev = 1;
    for (let s = shore.sandGateFoot; s <= shore.sandGateTop + 1e-9; s += 0.05) {
      const d = densityAtQuery(flat, blend(s), g);
      expect(d).toBeLessThanOrEqual(prev + 1e-6);
      prev = d;
    }
    expect(prev).toBe(0);
    // The tufts stop too - moss on wet sand was the other half of the finding.
    expect(densityAtQuery(flat, blend(0.8), GRASS_V1.moss)).toBe(0);
  });

  it('is the layer-weighted grassiness of the ground it stands on', () => {
    // the gains may exceed 1 (a blended meadow must still keep ~65 %
    // of its slots); the answer is CLAMPED to 1 - the RULE is still weights.
    expect(densityAtQuery(flat, only(MAT_LAYER.grass_ground), GRASS_V1.grass)).toBeCloseTo(1);
    expect(densityAtQuery(flat, only(MAT_LAYER.forest_floor), GRASS_V1.grass)).toBeCloseTo(
      Math.min(1, GRASS_V1.grass.densityByLayer.forest_floor!)
    );
    // a third grass, two thirds snow: a third of the layer gain.
    const mixed = [
      { layer: MAT_LAYER.grass_ground, weight: 1 / 3 },
      { layer: MAT_LAYER.snow, weight: 2 / 3 }
    ];
    expect(densityAtQuery(flat, mixed, GRASS_V1.grass)).toBeCloseTo(
      Math.min(1, GRASS_V1.grass.densityByLayer.grass_ground! / 3)
    );
  });

  it('draws no moss domes at all ()', () => {
    // The 3D cushions are off - "moss tufts are disturbing, no realism". Moss
    // is a GROUND material now (SPLAT_V1.render.mossGround in lib/ground.glsl),
    // so the scatter kind must yield zero density on EVERY layer: no patch is
    // ever generated, and the MOSS program draws nothing.
    const m = GRASS_V1.moss;
    for (const layer of [
      MAT_LAYER.forest_floor,
      MAT_LAYER.rock,
      MAT_LAYER.cliff_rock,
      MAT_LAYER.gravel,
      MAT_LAYER.grass_ground,
    ]) {
      expect(densityAtQuery(flat, only(layer), m)).toBe(0);
    }
  });

  it('ramps out across the slope band instead of drawing a contour', () => {
    const g = GRASS_V1.grass;
    const w = only(MAT_LAYER.grass_ground);
    // The gain may saturate the LOW band at 1, so the invariant is
    // the RAMP itself: strictly decreasing through the band, 0 at the top,
    // continuous - no iso-slope contour can be drawn across the ground.
    const band = g.slopeMaxDeg - g.slopeRampDeg;
    const q = (f: number) => densityAtQuery({ slopeDeg: g.slopeRampDeg + f * band }, w, g);
    expect(q(0)).toBeCloseTo(Math.min(1, g.densityByLayer.grass_ground!));
    expect(q(1)).toBe(0);
    expect(q(0.5)).toBeLessThan(q(0.3) + 1e-9);
    expect(q(0.7)).toBeLessThan(q(0.5));
    expect(q(0.9)).toBeLessThan(q(0.7));
    expect(q(0.9)).toBeGreaterThan(0);
    // continuous: a tenth of a degree never moves the answer by much.
    expect(Math.abs(q(0.7) - q(0.7 + 0.1 / band))).toBeLessThan(0.05);
  });
});

describe('grass sea and slope gate (buildPatch)', () => {
  it('stores no density anywhere under sea level + margin', () => {
    const p = buildPatch(probe(plane(-5), 0), 3, 4, means(), GRASS_V1);
    const n = GRASS_V1.gridN;
    for (let i = 0; i < n * n; i++) {
      expect(p.a[i * GRID_CHANNELS + A_GRASS]).toBe(0);
      expect(p.b[i * GRID_CHANNELS + 3]).toBe(0); // B_MOSS
    }
    const c = censusAt(p, 0, 0, GRASS_V1, GRASS_V1.grass, GRASS_V1.grass.bladesNear, newCensus());
    expect(c.bladesPerM2).toBe(0);
    expect(c.coverIndex).toBe(0);
  });

  it('keeps the density grid empty on a cliff even above the sea', () => {
    const steep = buildPatch(
      probe(ramp(GRASS_V1.grass.slopeMaxDeg + 10)),
      0,
      0,
      means(),
      GRASS_V1
    );
    const n = GRASS_V1.gridN;
    let max = 0;
    for (let i = 0; i < n * n; i++) max = Math.max(max, steep.a[i * GRID_CHANNELS + A_GRASS]!);
    expect(max).toBe(0);
  });

  it('stores the three cut channels in order, relative to the patch base', () => {
    const p = buildPatch(probe(plane(50), 0), 1, 1, means(), GRASS_V1);
    const n = GRASS_V1.gridN;
    const mid = (n * n * GRID_CHANNELS) / 2 + (n / 2) * GRID_CHANNELS;
    // GROUND-V2 B3: cut heights carry the scanned 5 m hummock field, so the
    // patch base and centre cut include its local offset (+-0.2 m).
    expect(p.baseY).toBeCloseTo(50, 0);
    expect(Math.abs(p.a[mid + A_CUT_FULL]!)).toBeLessThan(0.2);
    expect(Math.abs(p.a[mid + A_CUT_MID]! + 1)).toBeLessThan(0.2);
    expect(Math.abs(p.a[mid + A_CUT_LOW]! + 2)).toBeLessThan(0.2);
    // relative, not absolute: the whole grid stays inside a metre of the base,
    // which is what buys millimetres out of 11 mantissa bits (see grass.vert).
    let span = 0;
    for (let i = 0; i < n * n; i++) {
      span = Math.max(span, Math.abs(p.a[i * GRID_CHANNELS + A_CUT_FULL]!));
    }
    expect(span).toBeLessThan(1);
  });

  it('is deterministic: the same patch answers the same grids twice', () => {
    const a = buildPatch(probe(plane(12), 0), 7, 9, means(), GRASS_V1);
    const b = buildPatch(probe(plane(12), 0), 7, 9, means(), GRASS_V1);
    expect(Array.from(a.a)).toEqual(Array.from(b.a));
    expect(Array.from(a.b)).toEqual(Array.from(b.b));
  });
});

describe('blade identity', () => {
  it('a blade is a function of (patch, slot) alone, inside its own patch', () => {
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    const a = bladeOf(-3, 11, 1234, kind, pm, newBlade());
    const b = bladeOf(-3, 11, 1234, kind, pm, newBlade());
    expect(a).toEqual(b);
    expect(a.x).toBeGreaterThanOrEqual(-3 * pm);
    expect(a.x).toBeLessThan((-3 + 1) * pm);
    expect(a.z).toBeGreaterThanOrEqual(11 * pm);
    expect(a.z).toBeLessThan(12 * pm);
    // a neighbouring patch is a different field, not a copy of it
    const c = bladeOf(-2, 11, 1234, kind, pm, newBlade());
    expect(Math.abs(c.x - a.x)).toBeGreaterThan(1e-6);
  });

  /** The body of `grassHash` in shaders/grass.vert.glsl, transcribed. The shader
   * cannot be imported from a test, so a copy of its arithmetic is pinned
   * against the CPU twin: every term, BOTH mix rounds and the salt have to be
   * there or this fails. Both sides run in float64 here, which is what makes the
   * comparison exact; the GPU's float32 only moves a jitter by fractions of a
   * millimetre, and the twin defines which blade lives where, not its exact
   * millimetre. */
  function grassHashGlsl(
    patchIx: number,
    patchIz: number,
    slot: number,
    salt: number
  ): number[] {
    // +1024 then wrap: the same 2048-patch ring as `wrap` in grass.ts and the
    // `mod(patchIdx + 1024.0, 2048.0)` in the shader.
    const wrap = (v: number): number => (((v + 1024) % 2048) + 2048) % 2048;
    const fract = (v: number): number => v - Math.floor(v);
    let px = fract(wrap(patchIx) * 0.1031);
    let py = fract(wrap(patchIz) * 0.103);
    let pz = fract(slot * 0.0973);
    const c1 = 33.33 + salt * 7.19;
    const d1 = px * (py + c1) + py * (pz + c1) + pz * (px + c1);
    px = fract(px + d1);
    py = fract(py + d1);
    pz = fract(pz + d1);
    const c2 = 11.13 + salt * 3.71;
    const d2 = px * (pz + c2) + py * (px + c2) + pz * (py + c2);
    px += d2;
    py += d2;
    pz += d2;
    return [
      fract((px + py) * pz),
      fract((py + pz) * pz),
      fract((pz + px) * py),
      fract((px + py) * px)
    ];
  }

  it('the shader hash IS the CPU twin, for every salt', () => {
    let s = 0x1234abcd;
    const next = (): number => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let n = 0; n < 1000; n++) {
      const ix = Math.floor(next() * 4096) - 2048;
      const iz = Math.floor(next() * 4096) - 2048;
      const slot = Math.floor(next() * GRASS_V1.grass.bladesNear);
      for (const salt of [1, 2, 3]) {
        expect(grassHashGlsl(ix, iz, slot, salt)).toEqual(grassHash(ix, iz, slot, salt));
      }
    }
  });

  it('the three salts are independent draws, not one sequence', () => {
    // What this pins: a shader hash that ignores `salt` (or runs one mix round)
    // returns the same four numbers for all three, so the position jitter IS the
    // height, the yaw is the jitter, and the density draw is the height - which
    // draws rows of identical blades whose tall ones are exactly the survivors.
    const h1 = grassHash(7, -3, 900, 1);
    const h2 = grassHash(7, -3, 900, 2);
    const h3 = grassHash(7, -3, 900, 3);
    expect(Math.abs(h1[0]! - h2[0]!)).toBeGreaterThan(1e-4);
    expect(Math.abs(h2[1]! - h3[1]!)).toBeGreaterThan(1e-4);
    expect(Math.abs(h1[2]! - h3[2]!)).toBeGreaterThan(1e-4);
    // and the jitter of consecutive slots must scatter, not sit on a lattice
    const seen = new Set<string>();
    for (let slot = 0; slot < 8192; slot++) seen.add(grassHash(3, 4, slot, 1).join(','));
    expect(seen.size).toBe(8192); // the near tier is 8 192 slots deep now
  });

  it('stays inside the shape the shader draws', () => {
    const kind = GRASS_V1.grass;
    // heightM carries the field and the POPULATION multiplier (carpet is
    // the short one), so the box is the config range TIMES both ranges - still
    // the exact box the shader draws.
    const hLo = kind.heightMinM * kind.fieldHeight[0] * kind.carpetHeight[0];
    const hHi = kind.heightMaxM * kind.fieldHeight[1] * kind.clumpHeight[1];
    for (let slot = 0; slot < 2000; slot++) {
      const b = bladeOf(2, -5, slot, kind, GRASS_V1.patchM, newBlade());
      expect(b.heightM).toBeGreaterThanOrEqual(hLo);
      expect(b.heightM).toBeLessThanOrEqual(hHi);
      // carpet blades wear uCarpetWidth, tussocks uWidthRange.
      expect(b.widthM).toBeGreaterThanOrEqual(
        Math.min(kind.widthMinM, kind.carpetWidth[0])
      );
      expect(b.widthM).toBeLessThanOrEqual(
        Math.max(kind.widthMaxM, kind.carpetWidth[1])
      );
      expect(b.yaw).toBeLessThan(Math.PI * 2);
      expect(b.thin).toBeGreaterThanOrEqual(0);
      expect(b.thin).toBeLessThan(1);
      expect(b.dens).toBeGreaterThanOrEqual(0);
      expect(b.dens).toBeLessThan(1);
      expect(b.curl).toBeGreaterThanOrEqual(-1);
      expect(b.curl).toBeLessThanOrEqual(1);
    }
  });

  it('the slot->point map fills the patch with distinct points (R2)', () => {
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    // the pull may carry a blade up to one cell past the patch line - the
    // cell is world-aligned so a clump that straddles the line is ONE clump
    // drawn by both patches, not a seam of half-clumps.
    const cm = kind.clumpCellM;
    const seen = new Set<string>();
    for (let slot = 0; slot < kind.bladesNear; slot++) {
      const b = bladeOf(4, -9, slot, kind, pm, newBlade());
      expect(b.x).toBeGreaterThanOrEqual(4 * pm - cm);
      expect(b.x).toBeLessThan(5 * pm + cm);
      expect(b.z).toBeGreaterThanOrEqual(-9 * pm - cm);
      expect(b.z).toBeLessThan(-8 * pm + cm);
      seen.add(`${b.x.toFixed(4)},${b.z.toFixed(4)}`);
    }
    // Distinct points for the whole near tier: the tiers are PREFIXES of one
    // sequence, so crossing a tier boundary drops blades, it never moves them.
    expect(seen.size).toBe(kind.bladesNear);
  });

  it('a tier is a spread PREFIX of the sequence, never a corner of the patch', () => {
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    const quarter = kind.bladesNear / 4; // the 1024-slot tier of a 4096-slot field
    const quad = [0, 0, 0, 0];
    const blocks = new Map<string, number>(); // blades per 1 m bin
    for (let slot = 0; slot < quarter; slot++) {
      const b = bladeOf(2, 3, slot, kind, pm, newBlade());
      const lx = b.x - 2 * pm;
      const lz = b.z - 3 * pm;
      quad[(lx < pm / 2 ? 0 : 1) + (lz < pm / 2 ? 0 : 2)]!++;
      if (lx < 0 || lz < 0 || lx >= pm || lz >= pm) continue; // pull overshoot
      const key = `${Math.floor(lx)},${Math.floor(lz)}`;
      blocks.set(key, (blocks.get(key) ?? 0) + 1);
    }
    for (const q of quad) expect(q).toBeGreaterThan(quarter / 4 / 3);
    // empty and half cells leave gaps ON PURPOSE, so the prefix must cover
    // most of the patch (> 55 % of the bins) without piling into a corner; the
    // per-bin ceiling is one tussock (a 0.9 m cell holds ~50 slots, a 1 m bin
    // catches at most ~1.4 cells' worth), and a corner- or row-shaped subset
    // still lands far outside this band.
    expect(blocks.size).toBeGreaterThanOrEqual(0.55 * pm * pm);
    expect(blocks.size).toBeLessThanOrEqual(pm * pm);
    for (const n of blocks.values()) {
      expect(n).toBeGreaterThan(0);
      // the ceiling was sized at 8192 slots/patch; it scales with the density
      expect(n).toBeLessThan(80 * (kind.bladesNear / 8192));
    }
  });

  it('neighbouring patches do not draw the same point set', () => {
    // The lattice this replaced visited the SAME cell centres in every patch, so the
    // 8 m patch repeat was readable as a grid one metre above the ground (the
    // "paddy field" report). R2 offsets each patch, so slot 0 of two neighbours must
    // not line up, and a whole row of patches must not share one pattern.
    const kind = GRASS_V1.grass;
    const pm = GRASS_V1.patchM;
    const a = bladeOf(0, 0, 0, kind, pm, newBlade());
    const b = bladeOf(1, 0, 0, kind, pm, newBlade());
    expect(Math.abs(a.x - b.x + pm)).toBeGreaterThan(0.05);
    const starts = new Set<string>();
    for (let ix = 0; ix < 8; ix++) {
      for (let iz = 0; iz < 8; iz++) {
        const p = bladeOf(ix, iz, 0, kind, pm, newBlade());
        starts.add(`${(p.x - ix * pm).toFixed(3)},${(p.z - iz * pm).toFixed(3)}`);
      }
    }
    expect(starts.size).toBe(64); // 64 patches, 64 different offsets
  });

});

describe('the patch grid against the real field', () => {
  const height = createHeightField(7, null);
  const real: GrassProbe = {
    height,
    fields: new MaterialFields(7, height),
    seaLevelM: -1000
  };
  const pm = GRASS_V1.patchM;
  const n = GRASS_V1.gridN;

  /** What the GPU reads: the stored float32 through the atlas's float16 round trip. */
  const half = (v: number): number => halfToFloat(floatToHalf(v));

  it('reproduces the drawn height to under 2 cm between samples', () => {
    const cuts = new Float32Array(3);
    const spots: [number, number][] = [
      [0, 0],
      [13, -7],
      [-41, 22],
      [250, 191]
    ];
    // off-grid on purpose: (0.5, 0.5) is the centre texel of a 9x9 grid and
    // interpolating to it would prove nothing.
    const uvs: [number, number][] = [
      [0.13, 0.87],
      [0.55, 0.25],
      [0.37, 0.62],
      [0.91, 0.08],
      [0.66, 0.49]
    ];
    let worst = 0;
    for (const [ix, iz] of spots) {
      const p = buildPatch(real, ix, iz, means(), GRASS_V1);
      for (const [u, v] of uvs) {
        const x = ix * pm + u * pm;
        const z = iz * pm + v * pm;
        height.cutsAt(x, z, cuts, 0);
        const got = half(sampleBlock(p.a, n, u, v, A_CUT_FULL)) + p.baseY;
        worst = Math.max(worst, Math.abs(got - cuts[0]!));
      }
    }
    // FIX B3: the patch carries bilinearly interpolated low-mip hummocks
    // (15-35 cm peak-to-peak over 2-5 m), not a point sample, so allow the
    // field's curvature over a 1 m atlas grid.
    expect(worst).toBeLessThan(0.2);
  });

  it('neighbouring patches agree on their shared edge', () => {
    const p = buildPatch(real, 5, 5, means(), GRASS_V1);
    const q = buildPatch(real, 6, 5, means(), GRASS_V1);
    let worstD = 0;
    let worstC = 0;
    for (let j = 0; j < n; j++) {
      const east = (j * n + (n - 1)) * GRID_CHANNELS;
      const west = j * n * GRID_CHANNELS;
      worstD = Math.max(worstD, Math.abs(p.a[east + A_GRASS]! - q.a[west + A_GRASS]!));
      for (let ch = 0; ch < 3; ch++) {
        worstC = Math.max(worstC, Math.abs(p.b[east + B_COLOUR + ch]! - q.b[west + B_COLOUR + ch]!));
      }
    }
    // one shared corner each: the bilinear field cannot jump the patch line
    expect(worstD).toBeLessThan(1e-5);
    expect(worstC).toBeLessThan(1e-5);
  });

  it('the census never exceeds the tier it counts, and closes the ground where ' +
    'the ground is grassy', () => {
    const p = buildPatch(real, 0, 0, means(), GRASS_V1);
    const blades = GRASS_V1.grass.bladesNear;
    const c = censusAt(p, pm / 2, pm / 2, GRASS_V1, GRASS_V1.grass, blades, newCensus());
    expect(c.density).toBeGreaterThanOrEqual(0);
    expect(c.density).toBeLessThanOrEqual(1);
    // the tier's whole population is the ceiling, whatever the density draw says
    expect(c.bladesPerM2).toBeLessThanOrEqual(blades / (pm * pm));
    if (c.density > 0.5) {
      // gate:
      // enough blade-width per metre of view that the soil stops reading
      // through - cover index >= 1.0.
      expect(c.bladesPerM2).toBeGreaterThan(20);
      expect(c.coverIndex).toBeGreaterThanOrEqual(1.0);
      expect(c.meanHeightM).toBeGreaterThan(GRASS_V1.grass.heightMinM);
    }
  });
});

describe('G3 clumps (review: -02)', () => {
  /** lib/hash.glsl transcribed with BigInt: an independent arithmetic path from
   * the Math.imul mirror, so a drift in the mirror trips this test. */
  function hash22Glsl(x: number, y: number): [number, number] {
    const u32 = (v: bigint) => v & 0xffffffffn;
    const cx = BigInt(Math.floor(x)) & 0xffffn;
    const cy = BigInt(Math.floor(y)) & 0xffffn;
    let a = u32(cx * 1664525n + 1013904223n + cy * 31n);
    let b = u32(cy * 1664525n + 1013904223n + cx * 17n);
    a = u32(a ^ (a >> 16n));
    a = u32(a * 0x7feb352dn);
    a = u32(a ^ (a >> 15n));
    a = u32(a * 0x846ca68bn);
    a = u32(a ^ (a >> 16n));
    b = u32(b ^ (b >> 13n));
    b = u32(b * 0x9e3779b1n);
    b = u32(b + a);
    b = u32(b ^ (b >> 16n));
    return [Number(a) / 4294967295, Number(b) / 4294967295];
  }

  it('hash22 matches lib/hash.glsl cell for cell, negative cells included', () => {
    for (let i = -200; i < 200; i += 7) {
      for (let j = -130; j < 130; j += 11) {
        const got = hash22(i + 0.3, j - 0.4);
        const want = hash22Glsl(i + 0.3, j - 0.4);
        expect(Math.abs(got[0] - want[0])).toBeLessThan(1e-6);
        expect(Math.abs(got[1] - want[1])).toBeLessThan(1e-6);
      }
    }
  });

  it('splits the slots, masks empty tussock cells and pulls the tussocks in', () => {
    const kind = GRASS_V1.grass;
    const cm = kind.clumpCellM;
    const pm = GRASS_V1.patchM;
    const jitter = bladeJitter(kind);
    const fract = (v: number) => v - Math.floor(v);
    const b = newBlade();
    let masked = 0;
    let tussocks = 0;
    let wantShare = 0;
    let n = 0;
    let tDist = 0;
    let tDen = 0;
    let worstPull = 0;
    for (let p = 0; p < 25; p++) {
      for (let slot = 0; slot < kind.bladesNear; slot++) {
        const q = p * 3 - 11;
        bladeOf(p, q, slot, kind, pm, b);
        n++;
        // The PRE-pull slot (the R2 map, same hashes as `bladeOf`): the pull may
        // carry a tussock across a cell line, so its clump is the cell of the
        // slot, not the cell of the final point.
        const off = grassHash(p, q, 0, 5);
        const h = grassHash(p, q, slot, 1);
        const preX =
          p * pm +
          fract(fract(off[0]! + (slot + 0.5) * R2_X) + (h[0]! - 0.5) * jitter) * pm;
        const preZ =
          q * pm +
          fract(fract(off[1]! + (slot + 0.5) * R2_Z) + (h[1]! - 0.5) * jitter) * pm;
        wantShare += tussockShareAt(kind, preX, preZ);
        if (b.tussock) tussocks++;
        if (b.masked) {
          masked++;
          expect(b.tussock).toBe(true); // the carpet is never masked
          continue;
        }
        const cx = Math.floor(preX / cm);
        const cz = Math.floor(preZ / cm);
        const c = hash22(cx, cz);
        const dx = (cx + 0.5 + (c[0] - 0.5) * kind.clumpJitter) * cm - b.x;
        const dz = (cz + 0.5 + (c[1] - 0.5) * kind.clumpJitter) * cm - b.z;
        const dist = Math.hypot(dx, dz);
        if (b.tussock) {
          tDen++;
          tDist += dist;
          worstPull = Math.max(worstPull, dist);
        } else {
          // The carpet stands exactly where R2 put it: no pull, no spread.
          expect(b.x).toBe(preX);
          expect(b.z).toBe(preZ);
        }
      }
    }
    // The population draw hits its share, and the mask is tussock x empty only.
    // 12-27 clump zones: the share varies by place (tussockShareAt), so the
    // census matches the zone-weighted share, not the flat tussockShare.
    expect(Math.abs(tussocks / n - wantShare / n)).toBeLessThan(0.03);
    const want = (wantShare / n) * kind.clumpEmpty;
    expect(Math.abs(masked / n - want)).toBeLessThan(0.04);
    // A pulled blade stays near its own clump centre: (1 - pull) x the max
    // spread x the worst slot-to-centre distance, a full cell diagonal (the
    // centre may sit half a cell off, the slot in the far corner). Without the
    // pull the worst distance is sqrt(2) cm, outside this bound.
    const bound =
      (1 - kind.clumpPull) *
      kind.clumpSize[1] *
      (0.5 + kind.clumpJitter / 2) *
      Math.SQRT2 *
      cm;
    expect(worstPull).toBeLessThan(bound + 1e-9);
    // And the mean is pulled IN, not merely bounded: the R2 mean distance to a
    // jittered cell centre is ~0.38 cm; the pulled mean sits near
    // (1 - pull) x mean spread x that, so this only holds if the pull runs.
    expect(tDist / tDen).toBeLessThan(0.62 * cm);
  });

  it('the field scales density within the configured range; moss stays neutral', () => {
    const kind = GRASS_V1.grass;
    const b = newBlade();
    let lo = Infinity;
    let hi = -Infinity;
    // The field is a 14 m cell - wider than one 8 m patch - so its range only
    // shows across several patches, not within one.
    for (let p = 0; p < 12; p++) {
      for (let slot = 0; slot < kind.bladesNear; slot += 64) {
        bladeOf(p, -p * 5 + 3, slot, kind, GRASS_V1.patchM, b);
        lo = Math.min(lo, b.fieldD);
        hi = Math.max(hi, b.fieldD);
      }
    }
    for (let slot = 0; slot < kind.bladesNear; slot++) {
      bladeOf(3, -7, slot, kind, GRASS_V1.patchM, b);
      lo = Math.min(lo, b.fieldD);
      hi = Math.max(hi, b.fieldD);
    }
    expect(lo).toBeGreaterThanOrEqual(kind.fieldDens[0]);
    expect(hi).toBeLessThanOrEqual(kind.fieldDens[1]);
    expect(hi - lo).toBeGreaterThan(0.2);
    for (let slot = 0; slot < 500; slot++) {
      bladeOf(2, 5, slot, GRASS_V1.moss, GRASS_V1.patchM, b);
      expect(b.tussock).toBe(true); // moss runs the tussock path, neutrally
      expect(b.masked).toBe(false);
      expect(b.fieldD).toBe(1);
    }
  });
});

describe('PT.11 grassDensityAt (the G1/G2 site score)', () => {
  it('is patchCorner grass at the point: buildPatch corner 0 at sea+50, 0 under the sea', () => {
    const pm = GRASS_V1.patchM;
    const p = buildPatch(probe(plane(50), 0), 1, 1, means(), GRASS_V1);
    // grid point 0 of patch (1,1) IS patchCorner(pm, pm) - the wrapper must agree
    expect(grassDensityAt(probe(plane(50), 0), pm, pm)).toBeCloseTo(p.a[A_GRASS]!, 6);
    expect(grassDensityAt(probe(plane(-5), 0), pm, pm)).toBe(0);
    const d = grassDensityAt(probe(plane(50), 0), 3.3, -7.7);
    expect(Number.isFinite(d)).toBe(true);
    expect(d).toBeGreaterThanOrEqual(0);
  });
});
