/* mossBake.ts - the OAK1 LAB's MOSS MASK, baked ONCE into a typed array (L5).
 * Purpose: refs 3/10/11 put green on the TOP faces of the limbs and on the trunk base, in
 *   patchy crusts with a ragged edge - not a uniform wash and not round blobs. The shader
 *   may not compute noise per frame (F3: 5.5 ms for exactly that), so the patchiness is
 *   baked here, once, into one RGBA8 array the lab uploads as a DataTexture; the shader
 *   then does ONE fetch and ONE mix, gated by the geometric normal and the height.
 * Inputs: an `OakMossBake` row (config/oakLab.ts) - every frequency and threshold lives
 *   there; this file holds no constants.
 * Outputs: RGBA8 at size^2, the mask in .rgb (a plain texture, not sRGB), alpha 255.
 *   SEAMLESS in u and v: every lattice period is an INTEGER number of cycles and the
 *   lattice index is taken modulo it, so the crust wraps around the trunk.
 * Invariants: pure, no three.js, no DOM, no Date, no Math.random - the same row gives the
 *   same bytes in a Node test as in the browser.
 * How to change safely: keep the periods integers; keep it a MASK (0..1 coverage), not a
 *   colour - the colour is a row value the shader mixes to. */
import type { OakMossBake } from '../../config/oakLab';
import { vnoise } from './barkBake';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Coverage 0..1 at one uv. Two octaves make the crust (a big patchy field plus a smaller
 * one so the outline is not a smooth blob), and the speckle octave eats the INTERIOR of a
 * crust so its inside is dappled the way a real moss colony is - a threshold alone gives a
 * soap-bubble patch, which is the thing the refs never show. */
export function mossAt(u: number, v: number, o: OakMossBake): number {
  const [px, py] = o.patches;
  const n = 0.62 * vnoise(u, v, px, py, o.seed) + 0.38 * vnoise(u, v, px * 2, py * 2, o.seed + 977);
  const body = clamp01((n - o.threshold) / o.softness);
  const [sx, sy, sa] = o.speckle;
  return clamp01(body * (1 - sa * (1 - vnoise(u, v, sx, sy, o.seed + 313))));
}

/** The whole tile as RGBA8 (mask in rgb, alpha 255 - what a DataTexture wants). */
export function bakeMossMask(o: OakMossBake): Uint8Array {
  const n = o.size, out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    const v = (y + 0.5) / n;
    for (let x = 0; x < n; x++) {
      const m = Math.round(mossAt((x + 0.5) / n, v, o) * 255);
      const i = (y * n + x) * 4;
      out[i] = m; out[i + 1] = m; out[i + 2] = m; out[i + 3] = 255;
    }
  }
  return out;
}

/** Coverage share, for the test: moss should crust a fifth to a third of the tile, never
 * the whole trunk (that reads as a painted tree) and never nothing (the shot shows none). */
export function mossCoverage(o: OakMossBake, samples = 96): number {
  let on = 0;
  for (let y = 0; y < samples; y++) {
    for (let x = 0; x < samples; x++) if (mossAt((x + 0.5) / samples, (y + 0.5) / samples, o) > 0.5) on++;
  }
  return on / (samples * samples);
}
