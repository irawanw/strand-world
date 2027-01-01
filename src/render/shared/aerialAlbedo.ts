/* shared/aerialAlbedo.ts - the colour the AERIAL ground wears (docs/realism/R2_FIX.md FIX.1c).
 *
 * Purpose: above `AIR_FADE_V1.farM` the blades, the cards and the parallax shell stand
 *   down and the ground carries the sward, pulled toward one colour by two terms:
 *   `groundShell.glsl`'s stroke-mean normalisation and its composite pull, and
 *   `groundGrassFloor.glsl`'s stand-in pull. FIX.1 hardwired all three to the card
 *   atlas mean; FIX.1b measured that mean as the DARK side (real/live 0.44 at 60 m,
 *   0.795 with the pull compiled out). This module turns that constant into the one
 *   config dial `REAL_V1.grass.aerial.albedo` and publishes its two uniforms.
 * Inputs: the bake result `app/systems.ts` just produced (its render target is the
 *   atlas we read the tip band from), the atlas mean that bake measured, and the
 *   config group + its URL arms (`?aerSrc=`, `?aerK=`).
 * Outputs: `uAerialAlbedo` (vec3, linear) and `uAerialAlbedoK` (float), shared by
 *   reference through `cardUniforms.ts` -> `U`, so every material that spreads `U`
 *   sees the one object; plus one boot console line with the measured numbers.
 * Invariants: both uniforms are read ONLY inside `#ifdef REAL_CARDS` terms that are
 *   multiplied by `uAir`, and `uAir` is 0 at eye level - so no value of this dial
 *   touches a walking plate, and live never compiles the terms at all (golden live
 *   0.000 %). `source: 'mean'` with `k: 1` reproduces the shipped FIX.1 pull exactly
 *   (measured 11-13: aer2b 46.18 / aer3b 48.37, the FIX.1b numbers), which is what
 *   makes the arm table comparable to FIX.1b - `k` 0.5 would weaken the stand-in pull
 *   that today already runs at full weight. The `tips` source reads the atlas the
 *   bake just drew - no second texture, no per-pixel term, one extra read-back per
 *   view row at boot (logged with the boot line).
 *   If the tip band comes back empty (a GPU that cannot read RGBA16F, or a sward
 *   that never reaches the tip rows) it falls back to the atlas mean and SAYS SO -
 *   a silent fallback would put a dark plate on the checker with no explanation.
 * How to change safely: the sources are measured numbers (see the config file); a new
 *   one is a case in `resolve()` plus a row in FIX.1c's arm table. Nothing here is
 *   per-frame: the write happens once, at boot, before the first ground draw. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { REAL_V1, realOn } from '../../config/realism';
import { aerialArmsFrom, type AerialAlbedoSource } from '../../config/grass/aerial';
import {
  TIP_STRIP_H_PX,
  tipFloorPx,
  tipMeanFromStrip,
  clumpAtlasLayout,
  type ClumpAtlasLayout,
  type ClumpBakeResult
} from '../grass/clumpCardSpec';

/** The shipped FIX.1 target, and the value the aerial uniforms hold until the bake
 * publishes (identical to `clumpAtlasMeanU()`'s own default, so a `?rk=CARDS` boot
 * that never bakes an atlas still pulls to the same colour it pulled to before). */
const MEAN_FALLBACK: readonly [number, number, number] = [0.034, 0.071, 0.021];

/** FIX.1c: the aerial albedo the ground's `uAir` terms mix to. One object, shared by
 * reference with every material that spreads `...U` (the `uAir` pattern). */
export const uAerialAlbedo = { value: new THREE.Vector3(...MEAN_FALLBACK) };
/** Its weight at full fade: the shell mixes `k * uAir`, the stand-in `k * uAir * siK`. */
export const uAerialAlbedoK = { value: REAL_V1.grass.aerial.albedo.k };

/** What this page will use: the URL arm wins over the config, junk = config. */
function resolve(): { source: AerialAlbedoSource; k: number } {
  const cfg = REAL_V1.grass.aerial.albedo;
  const arms = aerialArmsFrom(typeof window === 'undefined' ? '' : pageSearch());
  return { source: arms.source ?? cfg.source, k: arms.k ?? cfg.k };
}

/** Read the atlas's LIT TIP band back and return its alpha-weighted colour
 * (`tipMeanFromStrip`): one strip per view row, at `tipFloorPx`, averaged across the
 * rows of both views. Zero coverage means the read is not usable. */
function readTipMean(
  renderer: THREE.WebGLRenderer,
  rt: THREE.WebGLRenderTarget,
  lay: ClumpAtlasLayout
): { r: number; g: number; b: number; coverage: number } {
  const strip = new Uint16Array(lay.atlasPx * TIP_STRIP_H_PX * 4);
  let r = 0;
  let g = 0;
  let b = 0;
  let cov = 0;
  let rows = 0;
  try {
    const y0 = tipFloorPx(lay.cellPx);
    for (let view = 0; view < lay.views; view++) {
      renderer.readRenderTargetPixels(rt, 0, view * lay.cellPx + y0, lay.atlasPx, TIP_STRIP_H_PX, strip);
      const m = tipMeanFromStrip(strip);
      if (m.coverage <= 0) continue;
      r += m.r;
      g += m.g;
      b += m.b;
      cov += m.coverage;
      rows++;
    }
  } catch {
    return { r: 0, g: 0, b: 0, coverage: 0 }; // no RGBA16F read-back on this GPU
  }
  if (rows === 0) return { r: 0, g: 0, b: 0, coverage: 0 };
  return { r: r / rows, g: g / rows, b: b / rows, coverage: cov / rows };
}

/** Publish the dial. Called once per boot by `app/systems.ts` right after
 * `bootClumpAtlas`, with what that bake left behind (`clumpAtlasBake()`, null on a
 * live or `?rk=CARDS` page - then the pull keeps the shipped default colour). The
 * bake is a PARAMETER, not an import: importing clumpCardAtlas here would close a
 * cycle through shared/uniforms -> cardUniforms -> this file. */
export function publishAerialAlbedo(
  renderer: THREE.WebGLRenderer,
  // RP4 (planner 08:45): the clump-card atlas is deleted, so the bake is always null
  // and the pull keeps the shipped default colour; the params stay for the tip read.
  bake: ClumpBakeResult | null = null,
  atlasMean: THREE.Vector3 = new THREE.Vector3(...MEAN_FALLBACK)
): void {
  if (!realOn()) return; // live compiles none of the terms this feeds
  const { source, k } = resolve();
  const cfg = REAL_V1.grass.aerial.albedo;
  let tips = { r: 0, g: 0, b: 0, coverage: 0 };
  let readMs = 0;
  if (bake !== null) {
    const t0 = performance.now();
    tips = readTipMean(renderer, bake.rt, clumpAtlasLayout(REAL_V1.grass.cards));
    readMs = performance.now() - t0;
  }
  let rgb: readonly [number, number, number] = [atlasMean.x, atlasMean.y, atlasMean.z];
  let fell = '';
  if (source === 'live') rgb = cfg.live;
  else if (source === 'tips') {
    if (tips.coverage > 0) rgb = [tips.r, tips.g, tips.b];
    else {
      fell = ' TIP BAND EMPTY (coverage 0) - fell back to the atlas mean';
    }
  }
  uAerialAlbedo.value.set(rgb[0], rgb[1], rgb[2]);
  uAerialAlbedoK.value = k;
  const msg =
    `[aerialAlbedo] source=${source} k=${k.toFixed(2)} rgb ` +
    `${rgb[0].toFixed(4)} ${rgb[1].toFixed(4)} ${rgb[2].toFixed(4)} ` +
    `(atlas mean ${atlasMean.x.toFixed(3)} ${atlasMean.y.toFixed(3)} ${atlasMean.z.toFixed(3)}; ` +
    `tips ${tips.r.toFixed(3)} ${tips.g.toFixed(3)} ${tips.b.toFixed(3)} cov ${tips.coverage.toFixed(3)} ` +
    `in ${readMs.toFixed(2)} ms)`;
  (fell ? console.warn : console.info)(`${msg}${fell}`);
}
