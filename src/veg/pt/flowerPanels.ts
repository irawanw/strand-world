/* flowerPanels.ts - paint our LIVE near-head flower surfaces into a PT species'
 * leaf atlas, so the cheap TreeGen flower wears the same petal as the live mesh.
 * Purpose: the live daisy ray and yarrow floret get their silhouette and paint
 *   from FRAGMENT shaders (forbHead.frag.glsl petalColour, forbHeadYarrow.frag.glsl
 *   yarrowPetal). A PT plant has one leaf material, so instead of re-shaping
 *   geometry we write the same function into an atlas panel: the alpha carries
 *   the cut (alpha-to-coverage at 0.43, exactly the live cut's method) and the
 *   albedo/normal the ridges. Painted in the PT worker (pt.worker.ts wireMaps),
 *   so the near tiers AND the impostor bake read the same texels.
 * Inputs: the RGBA8 albedo/normal/orm wire maps of one species, its TreeGen name.
 * Outputs: the maps, edited in place inside the named panel only.
 * Panel UV (surfaces.js vertex): u_atlas = 0.5 + 0.25 * (panel % 2 + 0.055 + 0.89 u),
 *   v_atlas = 0.5 + 0.25 * ((panel >> 1) + 0.055 + 0.89 v); u, v in 0..1 are the
 *   organ's own coordinates. Daisy ray: u = 0.5 + 0.5 * side (side -1..1 across),
 *   v = t (0 root -> 1 tip). The 0.055 margins stay untouched (mip bleed).
 * Invariants: every constant is NEAR_HEAD_V1's (or the shader's own literal);
 *   no three import (worker-safe); deterministic (no RNG, hash only).
 * How to change safely: change forbHead.frag.glsl petalColour and this file
 *   together, then compare the flower lab oxeye with bench/review/daisy_head_vs_ref. */
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import { paintNearHeadDiscAlbedo } from './daisyDiscPaint';
import { FLOWER_SURFACE_OF } from '../../catalog/flowerSurfaces';

/** One RGBA8 map as the PT worker hands it over. */
export interface PanelMap { data: Uint8Array; w: number; h: number }

/** The flower atlas panel that the cheap daisy rays sample (surfaces.js). */
export const DAISY_RAY_PANEL = 1;

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const srgb8 = (v: number): number => {
  const x = Math.min(1, Math.max(0, v));
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
};
/** lib/hash.glsl-style value hash (only for the faint per-texel grain). */
const hash2 = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Visit every texel of `panel`'s organ rectangle with its organ (u, v). */
function forPanel(m: PanelMap, panel: number,
  fn: (i: number, u: number, v: number, du: number, dv: number) => void): void {
  const u0 = 0.5 + 0.25 * ((panel % 2) + 0.055), v0 = 0.5 + 0.25 * ((panel >> 1) + 0.055);
  const span = 0.25 * 0.89;
  const x0 = Math.floor(u0 * m.w), x1 = Math.ceil((u0 + span) * m.w);
  const y0 = Math.floor(v0 * m.h), y1 = Math.ceil((v0 + span) * m.h);
  const du = 1 / (span * m.w), dv = 1 / (span * m.h);
  for (let py = y0; py < y1; py++) {
    const v = ((py + 0.5) / m.h - v0) / span;
    for (let px = x0; px < x1; px++) {
      const u = ((px + 0.5) / m.w - u0) / span;
      fn((py * m.w + px) * 4, Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v)), du, dv);
    }
  }
}

/** forbHead.frag.glsl petalColour() on the atlas: the elliptical round tip
 * (petalTipRoundFrac) as ALPHA, the 2-3 broad ridges as a NORMAL tilt plus their
 * faint albedo trace (petalRidgeAlb), and the per-strap grain. The colour itself
 * (petalLit x rayDarken: edge/outer/root/contact) stays in the vertex colour the
 * cheap head already bakes, so the albedo here is RELATIVE (1 = petalLit). */
export function paintDaisyRayPanel(albedo: PanelMap, normal: PanelMap, orm: PanelMap): void {
  const c = NEAR_HEAD_V1;
  const cap = Math.max(c.petalTipRoundFrac, 1e-3);
  const G = Math.max(c.petalGrooves, 1);
  const ridgeAlb = c.petalRidgeAlb;
  const lit = c.petalLit, shd = c.petalShade;
  forPanel(albedo, DAISY_RAY_PANEL, (i, u, t, du, dv) => {
    const lat = 2 * u - 1;
    // the round end: tip circle of radius cap centred at t = 1 - cap
    const tipAt = 1 - cap * (1 - Math.sqrt(Math.max(1 - lat * lat, 0)));
    // one texel of coverage ramp, as the shader's smoothstep over fwidth(t)
    const cov = smooth(tipAt + 1.5 * dv, tipAt - 1.5 * dv, t);
    // the ridges: crest 1 on a ridge, 0 in a furrow; gone before the tip
    const ph = 2 * Math.PI * Math.abs(lat) * G;
    const crest = 0.5 + 0.5 * Math.cos(ph);
    const fade = 1 - smooth(0.62, 0.9, t);
    const furrow = (1 - crest) * ridgeAlb * fade;
    let k = 1 - 0.16 * ridgeAlb * smooth(0.3, 0.02, crest) * fade;
    k *= 1 + crest * 0.3 * ridgeAlb * fade;
    k *= 1 + (hash2(u * 37, t * 37) - 0.5) * c.petalGrain;
    // furrow tint toward petalShade, relative to petalLit (the vertex colour)
    const r = k * (1 + (shd[0] / lit[0] - 1) * furrow * 0.5);
    const g = k * (1 + (shd[1] / lit[1] - 1) * furrow * 0.5);
    const b = k * (1 + (shd[2] / lit[2] - 1) * furrow * 0.5);
    albedo.data[i] = srgb8(r);
    albedo.data[i + 1] = srgb8(g);
    albedo.data[i + 2] = srgb8(b);
    albedo.data[i + 3] = Math.round(255 * cov);
    // tangent-space normal (u = across): the furrow leans toward the nearer ridge
    const tilt = -Math.sin(ph) * Math.sign(lat || 1) * c.ridgeMul * 0.5 * fade;
    const l = Math.hypot(tilt, 1);
    normal.data[i] = Math.round(127.5 + 127.5 * (tilt / l));
    normal.data[i + 1] = 128;
    normal.data[i + 2] = Math.round(127.5 + 127.5 * (1 / l));
    normal.data[i + 3] = 255;
    // ORM: full AO, matte (the near daisy has no specular), not metal
    orm.data[i] = 255;
    orm.data[i + 1] = 240;
    orm.data[i + 2] = 0;
    orm.data[i + 3] = 255;
    void du;
  });
}

/** Paint every live-head surface a PT species borrows. Called once per species
 * build in the PT worker, before the maps are handed to the near tiers and the
 * impostor bake. `species` is the TreeGen recipe name. */
export function paintFlowerPanels(species: string,
  leaf: { albedo: PanelMap; normal: PanelMap; orm: PanelMap }): void {
  if (FLOWER_SURFACE_OF[species] === 'daisyRay') {
    paintDaisyRayPanel(leaf.albedo, leaf.normal, leaf.orm);
    paintNearHeadDiscAlbedo(leaf.albedo.data, leaf.albedo.w, leaf.albedo.h);
  }
}
