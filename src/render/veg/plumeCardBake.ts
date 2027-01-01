/* plumeCardBake.ts - CP2.6: bake the grass seed-head card ONCE at boot.
 *
 * Purpose: produce the 128x256 RGBA card (plumeCardBake.frag.glsl) that CP2.7's
 * `grassPlume` species draws as crossed quads, publish it as `U.uPlumeCard`, and
 * read back its alpha-weighted mean colour (Recipe H7) as `U.uPlumeMean` - the
 * flat colour the far-card branch will use past 25 m.
 * Inputs: the renderer + PLUME_V1.card; the URL flag `?dbg=plumecard=1`.
 * Outputs: U.uPlumeCard / U.uPlumeMean, one `[plumeCard] ... ms ...` log line,
 * and on the debug URL a corner plate (canvas, like clumpAtlasView).
 * Invariants:
 *   - the plumbing is borrowed, not new (checker 02:44): bakeTarget +
 *     createBakeSession + bakeFieldQuad + macroBake.vert.glsl, exactly as
 *     macroTexture.ts drives them - the session restores the renderer and owns
 *     the material's dispose;
 *   - a live page never bakes: bootPlumeCard returns before any GL when off;
 *   - the read-back is the whole 128x256 card, once, into Uint8Array - the mean
 *     is alpha-weighted (a card's colour IS its covered pixels);
 *   - bake budget: 5 ms (the log line says the honest warm number).
 * How to change safely: the card fills the target; the fragment's uv comes from
 * gl_FragCoord/uPx, so a new target size only needs `uPx` and the plate to agree. */
import { pageSearch } from '../../core/pageSearch';
import * as THREE from 'three';
import { createBakeSession, bakeFieldQuad, bakeTarget } from '../scatter/bakeSession';
import { resolveGlsl } from '../shared/glslIncludes';
import fragSrc from '../../shaders/plumeCardBake.frag.glsl?raw';
import vertSrc from '../../shaders/macroBake.vert.glsl?raw';
import { PLUME_V1, type PlumeCardTuning } from '../../config/grass/plume';
import { U } from '../shared/uniforms';
import { realOn } from '../../config/realism';
import { pinRgba8Plate } from '../shared/plateView';

export const PLUME_CARD_W = 128;
export const PLUME_CARD_H = 256;

export interface PlumeCardBake {
  texture: THREE.Texture;
  /** kept so `?dbg=plumecard=1` can re-read the bytes after the session ends. */
  rt: THREE.WebGLRenderTarget;
  /** alpha-weighted mean colour, linear 0..1 (Recipe H7). */
  mean: THREE.Color;
  coverage: number;
  ms: number;
}

let lastBake: PlumeCardBake | null = null;

/** What the last boot bake produced, or null (CP2.7 reads the mean from here). */
export function plumeCardBake(): PlumeCardBake | null {
  return lastBake;
}

let asked: boolean | null = null;

/** True when the page asked for the plate: `?dbg=plumecard` or `?dbg=plumecard=1`
 * (the `?dbg=clumpatlas` precedent: a lab view read from the URL, not a knob). */
export function plumeCardViewRequested(): boolean {
  if (asked === null) {
    const dbg =
      typeof window === 'undefined'
        ? ''
        : (new URLSearchParams(pageSearch()).get('dbg') ?? '').trim().toLowerCase();
    asked = dbg === 'plumecard' || dbg === 'plumecard=1';
  }
  return asked;
}

const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

/** Bake the card: one full-target draw, one read-back, session restores the GL. */
export function bakePlumeCard(
  renderer: THREE.WebGLRenderer,
  card: PlumeCardTuning = PLUME_V1.card
): PlumeCardBake {
  const rt = bakeTarget(PLUME_CARD_H); // the options we want; the shape is the card's
  rt.setSize(PLUME_CARD_W, PLUME_CARD_H);
  const mat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uColour: { value: new THREE.Vector3(...card.colour) },
      uCard: { value: new THREE.Vector4(card.ellipses, card.axX, card.axY, card.spread) },
      uPx: { value: new THREE.Vector2(PLUME_CARD_W, PLUME_CARD_H) }
    },
    vertexShader: resolveGlsl(vertSrc),
    fragmentShader: resolveGlsl(fragSrc)
  });
  const quad = bakeFieldQuad(mat);
  const session = createBakeSession(renderer, rt, mat);
  session.fullViewport(PLUME_CARD_W, PLUME_CARD_H);
  renderer.render(quad.scene, bakeCam); // warm the link BEFORE the timer (atlas precedent)
  /* CP2.7: the card MINIFIES hard at 5-25 m (a 128x256 card on a 3.5 cm quad);
   * without mips the alpha test shimmers. Set before the timed draw - three
   * builds the chain as part of that render (the clump atlas rule). */
  rt.texture.generateMipmaps = true;
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const t0 = performance.now();
  renderer.render(quad.scene, bakeCam);
  const px = new Uint8Array(PLUME_CARD_W * PLUME_CARD_H * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, PLUME_CARD_W, PLUME_CARD_H, px);
  const ms = performance.now() - t0;
  session.end();
  quad.mesh.geometry.dispose();

  let sr = 0, sg = 0, sb = 0, sa = 0;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] ?? 0;
    sr += (px[i] ?? 0) * a; sg += (px[i + 1] ?? 0) * a; sb += (px[i + 2] ?? 0) * a; sa += a;
  }
  const n = Math.max(1, sa);
  const mean = new THREE.Color(sr / n / 255, sg / n / 255, sb / n / 255);
  const coverage = sa / (PLUME_CARD_W * PLUME_CARD_H * 255);
  return { texture: rt.texture, rt, mean, coverage, ms };
}

/** Boot hook (app/systems.ts, after bootClumpAtlas): bake, publish, report.
 * Real mode only - a live page never bakes and never pays the ms. */
export function bootPlumeCard(renderer: THREE.WebGLRenderer): void {
  if (!realOn()) return;
  const r = bakePlumeCard(renderer);
  lastBake = r;
  U.uPlumeCard.value = r.texture;
  U.uPlumeMean.value.copy(r.mean);
  console.info(
    `[plumeCard] ${PLUME_CARD_W}x${PLUME_CARD_H} in ${r.ms.toFixed(2)} ms; ` +
      `mean rgb ${r.mean.r.toFixed(3)} ${r.mean.g.toFixed(3)} ${r.mean.b.toFixed(3)} ` +
      `(alpha-weighted, linear) coverage ${r.coverage.toFixed(3)}`
  );
  if (r.ms > 5) console.warn('[plumeCard] over its 5 ms bake budget');
  if (plumeCardViewRequested()) {
    // re-read through the renderer (the plate is a still of what the bake produced)
    const px = new Uint8Array(PLUME_CARD_W * PLUME_CARD_H * 4);
    renderer.readRenderTargetPixels(r.rt, 0, 0, PLUME_CARD_W, PLUME_CARD_H, px);
    pinRgba8Plate(px, PLUME_CARD_W, PLUME_CARD_H,
      Math.max(2, Math.floor(Math.min(window.innerWidth, window.innerHeight) * 0.8 / PLUME_CARD_H)));
  }
}
