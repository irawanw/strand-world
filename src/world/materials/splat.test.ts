/**
 * splat.test.ts - the rule engine: the landscape answers the rules are
 * supposed to make (a 50 deg flank is cliff, a beach is sand, leaf litter needs a
 * canopy, a crest wears to dirt, a dry plain is still covered), the blend
 * invariants the shader depends on (at least one layer, weights sum to 1, at most
 * topK, floor applied, ties deterministic), the anti-pop guarantee (bands ramp, so
 * a walk across a boundary never steps a weight), and the two CPU entry points
 * agreeing.
 * How to change safely: a failure here means the ground changes category
 * somewhere in the world - fix the rule in config/materials.ts, then re-shoot;
 * do not re-pin a wrong one. The GPU twin is pinned by splatTable.test.ts. */

import { describe, expect, it } from 'vitest';
import { HEIGHT_V1 } from '../../config/terrain';
import { msBudget } from '../../core/perfBudget.testUtil';
import {
  MAT_LAYER,
  MATERIALS_V1,
  type MaterialDef,
  type MatRule,
} from '../../config/materials';
import { SPLAT_V1 } from '../../config/splat';
import { rand } from '../../core/rng';
import { HeightV1 } from '../height/height';
import { MaterialFields } from './fields';
import {
  curvatureAt,
  materialScore,
  queryAt,
  slopeDegAt,
  splatInto,
  splatPrimary,
  splatWeights,
  type SplatQuery,
  bandScore,
  forestMask,
} from './splat';
import { ragged, RAGGED_OFFSET, warpQuery, type RuleInputs } from './warp';

const G = MAT_LAYER.grass_ground;
const F = MAT_LAYER.forest_floor;
const D = MAT_LAYER.dirt;
const GR = MAT_LAYER.gravel;
const R = MAT_LAYER.rock;
const C = MAT_LAYER.cliff_rock;
const S = MAT_LAYER.sand;
const SN = MAT_LAYER.snow;

/** A benign mid-plain place; each test varies one input. */
function place(over: Partial<SplatQuery> = {}): SplatQuery {
  return { slopeDeg: 4, heightM: 300, curvature: 0, moisture: 0.6, forest: 0, ...over };
}

/** Total variation between two blends, over the union of their layers. */
function tv(
  a: { layer: number; weight: number }[],
  b: { layer: number; weight: number }[],
): number {
  const m = new Map<number, number>();
  for (const x of a) m.set(x.layer, (m.get(x.layer) ?? 0) + x.weight);
  for (const x of b) m.set(x.layer, (m.get(x.layer) ?? 0) - x.weight);
  let s = 0;
  for (const v of m.values()) s += Math.abs(v);
  return s / 2;
}

/** The best raw band score any material gives this place (1 before preference). */
function bestScore(q: SplatQuery): number {
  let best = 0;
  for (const def of MATERIALS_V1) best = Math.max(best, materialScore(q, def, SPLAT_V1));
  return best;
}

describe('splat bands', () => {
  it('is 1 inside the band and ramps out over the softness', () => {
    expect(bandScore(20, 10, 2, 30, 2)).toBe(1);
    expect(bandScore(10, 10, 2, 30, 2)).toBeCloseTo(0.5, 6);
    expect(bandScore(8, 10, 2, 30, 2)).toBe(0);
    expect(bandScore(32, 10, 2, 30, 2)).toBe(0);
  });

  it('treats zero softness as an open side, not a hard edge', () => {
    expect(bandScore(0, 0, 0, 26, 5)).toBe(1); // slope 0 is inside a band starting at 0
    expect(bandScore(1e6, 0, 5, Infinity, 0)).toBe(1); // no ceiling
  });

  it('reads forestMin 0 as any density, including bare ground', () => {
    expect(forestMask(0, 0, SPLAT_V1.forestSoft)).toBe(1);
    expect(forestMask(0.5, 0.5, 0.12)).toBeCloseTo(0.5, 6);
    expect(forestMask(0.5, 0.9, 0.12)).toBe(1);
  });
});

describe('splat rules (the landscape answers)', () => {
  it('gives a 50 deg flank to cliff rock and takes it away from grass', () => {
    const q = place({ slopeDeg: 50 });
    expect(splatPrimary(q)).toBe(C);
    expect(materialScore(q, MATERIALS_V1[G]!, SPLAT_V1)).toBe(0); // grass ends at 26 deg
  });

  it('splits 30-45 deg between rock and cliff at the edge, not before it', () => {
    expect(splatPrimary(place({ slopeDeg: 38 }))).toBe(R);
    expect(splatPrimary(place({ slopeDeg: 46 }))).toBe(C);
    // Half-way through the ramp both are in the blend: that is what stops a hard
    // rock/cliff line walking up the flank.
    const mix = splatWeights(place({ slopeDeg: 45 }));
    expect(mix.map((m) => m.layer)).toEqual(expect.arrayContaining([R, C]));
  });

  it('keeps the beach at the waterline, not on the coastal plain', () => {
    expect(splatPrimary(place({ heightM: 0.5, slopeDeg: 3 }))).toBe(S);
    expect(splatPrimary(place({ heightM: -3, slopeDeg: 3 }))).toBe(S); // a wet beach
    // The plain behind the shore (the floor of the Ísafjörður DEM sits at 3-8 m) is
    // marsh and grass: wide shore band drew pale beach patches across the whole
    // valley floor, which the 10-30 `vista` gate called camouflage.
    expect(splatPrimary(place({ heightM: 8, slopeDeg: 3 }))).not.toBe(S);
    // The global 150 m height ramp would still be calling this sand at 40 m; the
    // row's own ramp is what keeps the shoreline a line.
    expect(
      materialScore(place({ heightM: 40 }), MATERIALS_V1[S]!, SPLAT_V1),
    ).toBeLessThan(0.05);
    expect(splatPrimary(place({ heightM: 40, slopeDeg: 3 }))).not.toBe(S);
  });

  it('puts snow on the high ground only', () => {
    expect(splatPrimary(place({ heightM: 1500, slopeDeg: 14 }))).toBe(SN);
    expect(splatPrimary(place({ heightM: 700, slopeDeg: 14 }))).not.toBe(SN);
  });

  it('needs a canopy for the dark moss floor, and falls back to grass without one', () => {
    expect(splatPrimary(place({ forest: 0.85, moisture: 0.62 }))).toBe(F);
    expect(splatPrimary(place({ forest: 0.1, moisture: 0.62 }))).toBe(G);
  });

  it('puts earth where the ground is dry and keeps wet ground green, at any landform', () => {
    // 12-30 ground request ("not full green; where it has enough water it can be
    // full green, elsewhere dirt, small rock"): dirt now follows the GROUND WETNESS
    // (materials/fields.ts groundMoisture: climate x 80 m dry patches + drainage
    // lines), not the curvature. The patch noise and the drainage lines give the
    // dry ground its shape, so a crest is no longer the camouflage summit print the
    // old concave-only rule guarded against (shots in review/gnd).
    expect(splatPrimary(place({ slopeDeg: 20, curvature: 0.6, moisture: 0.12 }))).toBe(D);
    expect(splatPrimary(place({ slopeDeg: 20, curvature: -0.6, moisture: 0.35 }))).toBe(G);
  });

  it('keeps the moist lowland green and turns only the dry ground to earth', () => {
    for (const c of [-0.8, 0, 0.8]) {
      expect(splatPrimary(place({ curvature: c, moisture: 0.05 }))).toBe(D);
      expect(splatPrimary(place({ curvature: c, moisture: 0.2 }))).toBe(D);
      expect(splatPrimary(place({ curvature: c, moisture: 0.5 }))).toBe(G);
      expect(splatPrimary(place({ curvature: c, moisture: 0.85 }))).toBe(G);
    }
    // A saturated hollow is a bog, and bog is moss, not dust.
    expect(splatPrimary(place({ curvature: -0.8, moisture: 0.9 }))).toBe(G);
    // the green floor starts at 0.12 and dirt ends at 0.27: 0.3 is already sward
    expect(splatPrimary(place({ moisture: 0.3 }))).toBe(G);
  });

  it('puts gravel on the steep shoulder AND in a steep hollow, never on the crest', () => {
    // a convex shoulder at walking slope is moss, not earth - dirt follows hollows
    // now. Once the slope passes 30 deg the worn-crown row is out of its band anyway and
    // the shoulder is scree. opened gravel's curvature band to the whole range
    // because scree also collects in a bowl under a rock wall - but the hollow itself
    // stays bedrock, because rock is the honest answer on a concave steep flank.
    expect(splatPrimary(place({ slopeDeg: 22, curvature: 0.8, moisture: 0.4 }))).toBe(G);
    expect(splatPrimary(place({ slopeDeg: 38, curvature: 0.8, moisture: 0.4 }))).toBe(GR);
    const inHollow = place({ slopeDeg: 38, curvature: -0.5, moisture: 0.4 });
    expect(materialScore(inHollow, MATERIALS_V1[GR]!, SPLAT_V1)).toBeGreaterThan(0);
    expect(splatPrimary(inHollow)).toBe(R);
  });

  it('covers the whole domain the world can produce', () => {
    // Every hole in the rule table shows up in the world as a flat patch of the
    // fallback colour along an iso-line, so the walk below is the coverage proof.
    // The bar is 0.3, not "anything above zero": where two bands genuinely cross
    // both score ~0.35 and that is correct. What must not happen is the whole
    // table scoring ~0.1, because a blend of near-zero scores is decided by
    // whichever second-place layer happens to be breathing - the normaliser
    // amplifies noise into the colour.
    let holes = 0;
    const worst: string[] = [];
    for (let s = 0; s <= 70; s += 5) {
      for (let h = HEIGHT_V1.seaFloorM; h <= 1800; h += 100) {
        for (const m of [0, 0.15, 0.35, 0.6, 0.85]) {
          for (const c of [-0.8, -0.3, 0, 0.3, 0.8]) {
            const q = place({ slopeDeg: s, heightM: h, moisture: m, curvature: c });
            const b = bestScore(q);
            if (b < 0.3) {
              holes++;
              if (worst.length < 6)
                worst.push(`s${s} h${h} m${m} c${c} -> ${b.toFixed(3)}`);
            }
          }
        }
      }
    }
    expect(holes, worst.join(' | ')).toBe(0);
  });

  it('draws every material in the table somewhere', () => {
    // A row that can never win is shipped texture that costs memory and sampling
    // for nothing (gravel's old band sat entirely inside dirt and rock and drew
    // nowhere), so reachability is a real property of the table, not trivia.
    const wins = new Map<number, number>();
    for (let s = 0; s <= 89; s += 1) {
      for (let h = HEIGHT_V1.seaFloorM; h <= 1900; h += 25) {
        for (const m of [0, 0.2, 0.45, 0.7, 0.95]) {
          for (const c of [-0.9, -0.5, -0.15, 0.15, 0.5, 0.9]) {
            for (const f of [0, 0.3, 0.6, 0.9]) {
              const top = splatPrimary(
                place({ slopeDeg: s, heightM: h, moisture: m, curvature: c, forest: f }),
              );
              wins.set(top, (wins.get(top) ?? 0) + 1);
            }
          }
        }
      }
    }
    // The rows THIS mode can place: a REAL-only row (config/materialsReal.ts) is scored
    // 0 while the realism mode is off, so it is unreachable here by design - its own
    // band's reachability is pinned in config/materials.test.ts with the mode armed.
    for (const def of MATERIALS_V1.filter((d) => !d.rule.realOnly)) {
      expect(wins.get(MAT_LAYER[def.id]) ?? 0, def.id).toBeGreaterThan(500);
    }
  });

  it('answers one full-weight layer when nothing in the table fits', () => {
    // The real table covers the domain, so the fallback is exercised with a table
    // that cannot fit: snow on a beach. The shader must still be handed exactly
    // one layer at weight 1 rather than an empty blend.
    const only = [MATERIALS_V1[MAT_LAYER.snow]!];
    expect(splatWeights(place({ heightM: 2, slopeDeg: 3 }), SPLAT_V1, only)).toEqual([
      { layer: 0, weight: 1 },
    ]);
  });
});

describe('splat blend invariants', () => {
  /** A deterministic spread of places across the whole input domain. */
  function sweep(n: number): SplatQuery[] {
    const out: SplatQuery[] = [];
    for (let i = 0; i < n; i++) {
      out.push({
        slopeDeg: rand(7, i, 1) * 89,
        heightM: -20 + rand(7, i, 2) * 1800,
        curvature: rand(7, i, 3) * 2 - 1,
        moisture: rand(7, i, 4),
        forest: rand(7, i, 5),
      });
    }
    return out;
  }

  it('returns at most topK layers, best first, weights summing to 1', () => {
    for (const q of sweep(4000)) {
      const w = splatWeights(q);
      expect(w.length).toBeGreaterThan(0);
      expect(w.length).toBeLessThanOrEqual(SPLAT_V1.topK);
      let sum = 0;
      for (let i = 0; i < w.length; i++) {
        expect(w[i]!.weight).toBeGreaterThan(0);
        expect(w[i]!.weight).toBeLessThanOrEqual(1);
        sum += w[i]!.weight;
        if (i > 0) expect(w[i - 1]!.weight).toBeGreaterThanOrEqual(w[i]!.weight);
      }
      expect(sum).toBeCloseTo(1, 9);
    }
  });

  it('drops layers below the floor of the winner', () => {
    for (const q of sweep(2000)) {
      const w = splatWeights(q);
      if (w.length < 2) continue;
      expect(w[w.length - 1]!.weight / w[0]!.weight).toBeGreaterThanOrEqual(
        SPLAT_V1.weightFloor - 1e-9,
      );
    }
  });

  it('breaks ties to the lower layer index', () => {
    // Two identical rows: a tie splits the blend, but the order must put the lower
    // index first, so a re-pack or a second worker cannot shuffle the layers.
    const row = MATERIALS_V1[G]!;
    const twin: MaterialDef = { ...row, rule: { ...row.rule } as MatRule };
    const w = splatWeights(place({ moisture: 0.6 }), SPLAT_V1, [row, twin]);
    expect(w.map((m) => m.layer)).toEqual([0, 1]);
    expect(w[0]!.weight).toBeCloseTo(w[1]!.weight, 12);
  });

  it('never steps a weight while walking (the anti-pop guarantee)', () => {
    // The guarantee is about WALKING across a boundary, not about stepping a config
    // axis: the beach is a deliberately tight 4 m band, so measured in metres of
    // ALTITUDE the shoreline moves fast on purpose (0.4 per 5 m). Measured in metres
    // of ground on the steepest coast the palette allows, it must crawl - and that
    // is the number the eye sees, because a fragment is a place on the ground.
    const stepM = 5;
    let worst = 0;
    let where = '';
    for (const slope of [0.5, 2, 4, 12, 30]) {
      const rise = Math.tan((slope * Math.PI) / 180);
      const dh = stepM * rise; // metres of altitude in metres of ground
      for (let d = stepM; d < 4000; d += stepM) {
        const h = 40 - d * rise;
        if (h < HEIGHT_V1.seaFloorM + 5) break; // below the world's own floor
        const a = place({ slopeDeg: slope, heightM: h });
        const b = place({ slopeDeg: slope, heightM: h - dh });
        const t = tv(splatWeights(a), splatWeights(b));
        if (t > worst) {
          worst = t;
          where = `${slope} deg at ${h.toFixed(1)} m`;
        }
      }
    }
    expect(worst, where).toBeLessThan(0.12);
  });

  it('moves a little per unit of each input field', () => {
    // The field axes are sampled per world metre by world/materials/fields.ts, so
    // these are the same guarantee expressed in field units. Thresholds are the
    // measured maxima with room, per axis: a hard edge (a band with no softness)
    // would blow all of them up to ~1.
    const worstOf = (
      mk: (v: number) => Partial<SplatQuery>,
      lo: number,
      hi: number,
      step: number,
    ) => {
      let worst = 0;
      for (let v = lo; v <= hi; v += step) {
        worst = Math.max(
          worst,
          tv(splatWeights(place(mk(v))), splatWeights(place(mk(v + step)))),
        );
      }
      return worst;
    };
    expect(worstOf((v) => ({ slopeDeg: v }), 0, 88, 0.5)).toBeLessThan(0.15);
    expect(worstOf((v) => ({ moisture: v }), 0, 0.98, 0.01)).toBeLessThan(0.06);
    expect(worstOf((v) => ({ forest: v }), 0, 0.98, 0.01)).toBeLessThan(0.06);
    expect(worstOf((v) => ({ curvature: v }), -0.98, 0.98, 0.02)).toBeLessThan(0.06);
  });

  it('changes owner a handful of times over a full slope sweep', () => {
    let changes = 0;
    let prev = splatPrimary(place({ slopeDeg: 0 }));
    for (let s = 0.5; s <= 89; s += 0.5) {
      const now = splatPrimary(place({ slopeDeg: s }));
      if (now !== prev) changes++;
      prev = now;
    }
    expect(changes).toBeLessThanOrEqual(5); // grass -> dirt -> gravel -> rock -> cliff
  });

  it('gives the flat-array path the same answer as the allocating one', () => {
    const layers = new Int32Array(SPLAT_V1.topK);
    const weights = new Float32Array(SPLAT_V1.topK);
    for (const q of sweep(4000)) {
      const n = splatInto(q, layers, weights, SPLAT_V1.topK);
      const ref = splatWeights(q);
      expect(n).toBe(ref.length);
      for (let i = 0; i < n; i++) {
        expect(layers[i]).toBe(ref[i]!.layer);
        expect(weights[i]!).toBeCloseTo(ref[i]!.weight, 6); // f32 output vs f64 sum
      }
    }
  });

  it('bakes a splat at worker speed', () => {
    const layers = new Int32Array(SPLAT_V1.topK);
    const weights = new Float32Array(SPLAT_V1.topK);
    const q = { slopeDeg: 4, heightM: 300, curvature: 0, moisture: 0.6, forest: 0 };
    const t0 = performance.now();
    for (let i = 0; i < 200_000; i++) {
      q.slopeDeg = rand(11, i, 1) * 89;
      q.heightM = rand(11, i, 2) * 1600;
      q.moisture = rand(11, i, 3);
      splatInto(q, layers, weights, SPLAT_V1.topK);
    }
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(msBudget(600)); // a 256x256 splat map is 65 k of these
  });
});

describe('splat inputs from the height field', () => {
  it('reads slope off a ramp in degrees', () => {
    expect(slopeDegAt({ heightAt: (x: number) => x }, 0, 0, 4)).toBeCloseTo(45, 6);
    expect(slopeDegAt({ heightAt: () => 123 }, 40, -90, 4)).toBe(0);
  });

  it('signs curvature convex positive, concave negative, and saturates', () => {
    const crest = { heightAt: (x: number, z: number) => -(x * x + z * z) / 200 };
    const bowl = { heightAt: (x: number, z: number) => (x * x + z * z) / 200 };
    expect(curvatureAt(crest, 0, 0, 4, 80)).toBeGreaterThan(0.9);
    expect(curvatureAt(bowl, 0, 0, 4, 80)).toBeLessThan(-0.9);
    expect(curvatureAt({ heightAt: () => 5 }, 0, 0, 4, 80)).toBe(0);
  });
});

describe('anti-camouflage (review: -30, TERRAIN_GUIDE section 14)', () => {
  // The "army camouflage" complaint: the ground was a mosaic of speckles the size of
  // the dimple that produced them, because the rules thresholded on the FULL-detail
  // slope. Two guarantees, both measurable without a GPU.
  it('measures the rule slope at landform scale, not on a 10 m dimple', () => {
    // A 12 deg ramp carrying a 10 m-wavelength, 0.6 m ripple (a boulder field). A
    // central difference at SPLAT_V1.sampleStepM spans 120 m, so the ripple cancels and
    // the material sees the hillside; the same difference at 2 m sees mostly the ripple,
    // which is the input that painted the speckles.
    const ramp = Math.tan((12 * Math.PI) / 180);
    const h = {
      heightAt: (x: number, _z: number) =>
        ramp * x + 0.6 * Math.sin((2 * Math.PI * x) / 10),
    };
    const landform = slopeDegAt(h, 5000, 5000, SPLAT_V1.sampleStepM);
    const detail = slopeDegAt(h, 5000, 5000, 2);
    expect(Math.abs(landform - 12)).toBeLessThan(1.5);
    expect(detail).toBeGreaterThan(landform + 10); // the knob is doing real work
  });

  it('keeps one dominant material per 300 m of hillside', () => {
    // 1.2 km of real ground around the `walk_close` gate camera, sampled every 20 m and
    // cut into 300 m cells. A cell must have ONE material clearly on top and at most
    // three materials above a tenth of it - a rocky flank legitimately carries grass,
    // outcrop and talus together, and the 10-30 complaint was not that, it was a jigsaw
    // of six equal speckles. A sample whose eight neighbours all disagree (a 20 m
    // island, which at a 300 m view is nothing but noise) must stay rare.
    const height = new HeightV1(7);
    const fields = new MaterialFields(7, height);
    const step = 20;
    const n = 60; // 1.2 km
    const x0 = -4300 - (n * step) / 2;
    const z0 = -5650 - (n * step) / 2;
    const prim: number[][] = [];
    for (let j = 0; j < n; j++) {
      const row: number[] = [];
      for (let i = 0; i < n; i++) {
        row.push(splatPrimary(queryAt(height, fields, x0 + i * step, z0 + j * step)));
      }
      prim.push(row);
    }
    const perCell = 15; // 300 m at 20 m spacing
    for (let cy = 0; cy < n / perCell; cy++) {
      for (let cx = 0; cx < n / perCell; cx++) {
        const count = new Map<number, number>();
        for (let j = 0; j < perCell; j++) {
          for (let i = 0; i < perCell; i++) {
            const v = prim[cy * perCell + j]![cx * perCell + i]!;
            count.set(v, (count.get(v) ?? 0) + 1);
          }
        }
        const total = perCell * perCell;
        let top = 0;
        let major = 0;
        for (const v of count.values()) {
          top = Math.max(top, v);
          if (v / total >= 0.1) major++;
        }
        expect(
          top / total,
          `cell ${cx},${cy} has no dominant material`,
        ).toBeGreaterThanOrEqual(0.4);
        expect(major, `cell ${cx},${cy} is a ${major}-way jigsaw`).toBeLessThanOrEqual(3);
      }
    }
    let isolated = 0;
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const v = prim[j]![i]!;
        let same = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) if (prim[j + dj]![i + di] === v) same++;
        }
        if (same === 1) isolated++;
      }
    }
    expect(isolated / ((n - 2) * (n - 2))).toBeLessThan(0.02);
  });
});

describe('G1b edge fray (review: -31 "golf land")', () => {
  /** An independent binary32 evaluation of the same four steps - what the GPU does.
   * warp.ts rounds every step the same way, so the two must agree EXACTLY, not
   * approximately: the field is a hash, and a value that is merely "close" means the
   * two read different lattice corners somewhere in the world, which puts scatter on a
   * material the shader never paints. Swap in a sin-hash and this fails on step one. */
  const f = Math.fround;
  const mod32 = (x: number, y: number): number => f(x - f(y * Math.floor(f(x / y))));
  function hash32(ix: number, iz: number): number {
    const n = mod32(f(f(ix * 3) + f(iz * 5)), 2048);
    const s = mod32(f(n * n), 4194304);
    const m = mod32(f(f(s * 0.25) + f(n * 37)), 4096);
    return mod32(f(m * 0.618034), 1);
  }
  function lattice32(x: number, z: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = f(x - ix);
    const fz = f(z - iz);
    const sx = f(f(fx * fx) * f(3 - f(2 * fx)));
    const sz = f(f(fz * fz) * f(3 - f(2 * fz)));
    const a = hash32(ix, iz);
    const lo = f(a + f(f(hash32(ix + 1, iz) - a) * sx));
    const c = hash32(ix, iz + 1);
    const hi = f(c + f(f(hash32(ix + 1, iz + 1) - c) * sx));
    return f(lo + f((hi - lo) * sz));
  }
  function ragged32(x: number, z: number, off: number): number {
    const r = SPLAT_V1.ragged;
    const v = f(
      f(0.6666667 * lattice32(f(f(x + off) / r.nearM), f(f(z + off) / r.nearM))) +
        f(0.3333333 * lattice32(f(f(x + off) / r.farM), f(f(z + off) / r.farM))),
    );
    return f(2 * v - 1);
  }

  it('computes the fray exactly the way the float32 shader does', () => {
    // +-10 km: past that, one float32 world-coordinate ulp (0.002 m at 10 km, 0.008 m
    // at 100 km) can straddle a 6 m lattice cell. That is the engine's float32 position
    // limit, shared by every world-space shader, not something this hash can fix.
    for (let i = 0; i < 3000; i++) {
      const x = -1e4 + rand(17, i, 1) * 2e4;
      const z = -1e4 + rand(17, i, 2) * 2e4;
      for (const off of Object.values(RAGGED_OFFSET)) {
        expect(ragged(x, z, off)).toBe(ragged32(x, z, off));
      }
    }
  });

  it('is a bounded, aperiodic field, and each input gets its own', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 4000; i++) {
      const x = rand(19, i, 1) * 4000 - 2000;
      const z = rand(19, i, 2) * 4000 - 2000;
      const v = ragged(x, z, RAGGED_OFFSET.heightM);
      expect(Number.isFinite(v)).toBe(true);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(lo).toBeGreaterThanOrEqual(-1);
    expect(hi).toBeLessThanOrEqual(1);
    expect(hi - lo).toBeGreaterThan(1.4); // a collapsed hash would still pass the range
    // Four fields, four offsets: the slope fray must not be the moisture fray.
    let same = 0;
    for (let i = 0; i < 200; i++) {
      const x = rand(23, i, 1) * 900;
      const z = rand(23, i, 2) * 900;
      if (
        Math.abs(
          ragged(x, z, RAGGED_OFFSET.slopeDeg) - ragged(x, z, RAGGED_OFFSET.moisture),
        ) < 1e-6
      )
        same++;
    }
    expect(same).toBe(0);
  });

  it('frays at metre scale without stepping a band on a single step', () => {
    // The point of the 6 m octave: 24 m apart the inputs must genuinely disagree, or
    // the edge is as smooth as before. And 0.5 m apart (one walk step) they must not,
    // or the anti-pop guarantee the moisture field pins dies the same way.
    let far = 0;
    let near = 0;
    for (let i = 0; i < 600; i++) {
      const x = rand(29, i, 1) * 6000 - 3000;
      const z = rand(29, i, 2) * 6000 - 3000;
      const v = ragged(x, z, RAGGED_OFFSET.curvature);
      far = Math.max(far, Math.abs(ragged(x + 24, z + 24, RAGGED_OFFSET.curvature) - v));
      near = Math.max(near, Math.abs(ragged(x + 0.5, z, RAGGED_OFFSET.curvature) - v));
    }
    expect(far).toBeGreaterThan(0.3);
    expect(near).toBeLessThan(0.25);
  });

  it('moves the rule inputs by at most the configured amplitudes, and never past a domain', () => {
    const w = SPLAT_V1.warp;
    const r = SPLAT_V1.ragged;
    for (let i = 0; i < 800; i++) {
      const x = rand(31, i, 1) * 20000 - 10000;
      const z = rand(31, i, 2) * 20000 - 10000;
      const input: RuleInputs = {
        slopeDeg: rand(31, i, 3) * 90,
        heightM: -40 + rand(31, i, 4) * 1600,
        curvature: rand(31, i, 5) * 2 - 1,
        moisture: rand(31, i, 6),
      };
      const out = warpQuery(input, x, z);
      expect(Math.abs(out.slopeDeg - input.slopeDeg)).toBeLessThanOrEqual(
        w.slopeDeg + r.slopeDeg + 1e-9,
      );
      expect(Math.abs(out.heightM - input.heightM)).toBeLessThanOrEqual(
        w.heightM + r.heightM + 1e-9,
      );
      expect(out.curvature).toBeGreaterThanOrEqual(-1);
      expect(out.curvature).toBeLessThanOrEqual(1);
      expect(out.moisture).toBeGreaterThanOrEqual(0);
      expect(out.moisture).toBeLessThanOrEqual(1);
    }
  });

  it('keeps a warped 50 deg flank on rock, with moss only as a tint', () => {
    // splatWarpS and the ragged fray together move the slope the rules SEE by
    // warp.slopeDeg + ragged.slopeDeg (8 deg), so the RAW cut at 50 deg that the rules
    // test above pins is not a guarantee on the warped path: the worst reading of a true
    // 50 deg flank is 42 deg, where grass still has membership. What has to hold - and
    // what raising ragged.slopeDeg past a few degrees would break - is that moss never
    // WINS a cliff face and stays a tint. Measured worst over these 1200 places: 0.069,
    // so the bound below fails if anyone doubles the fray amplitude.
    const shift = SPLAT_V1.warp.slopeDeg + SPLAT_V1.ragged.slopeDeg;
    let worstGrass = 0;
    for (let i = 0; i < 400; i++) {
      const x = rand(37, i, 1) * 4000;
      const z = rand(37, i, 2) * 4000;
      for (const slopeDeg of [50, 53, 62]) {
        const q = warpQuery(
          { slopeDeg, heightM: 400, curvature: 0, moisture: 0.6 },
          x,
          z,
        );
        expect(Math.abs(q.slopeDeg - slopeDeg)).toBeLessThanOrEqual(shift + 1e-6);
        const blend = splatWeights({ ...place(), slopeDeg: q.slopeDeg });
        expect(blend[0]!.layer, `${slopeDeg} deg at ${x.toFixed(0)}`).not.toBe(G);
        worstGrass = Math.max(worstGrass, blend.find((m) => m.layer === G)?.weight ?? 0);
      }
    }
    expect(worstGrass).toBeLessThan(0.15);
  });
});
