/* farShadeMap.ts - FAR SHADE F1: a plain top-down map of the field crowns' shade past
 * the sun cascade reach. The bake (farShadeBake) splats one soft ellipse per tree into an
 * RGBA8 target cleared to white; this module only samples it. A single texture fetch per
 * terrain fragment replaces any idea of a fourth cascade or a per-frame tree pass.
 * Inputs: a bake texture + its world XZ bounds (set), a world position (term), and the
 *   optional world-anchored vista map (setVista, FLY CP1) sampled under the near map;
 *   REAL_V1.shadow.vistaShade.blend sets the near->vista crossfade band width.
 * Outputs: a [0,1] shade factor, 1 outside the maps and inside the cascade reach.
 * Invariants: row 0 is world -Z = minZ on WebGPU (same convention as forestShadeMap);
 *   ?farShade=0 disables both maps forever; ?vistaShade=0 only skips setVista.
 * The far map is fully on BEFORE the cascades start fading, so inside the shared band the
 * terrain multiplies a faded cascade by the full far shade (union of the same occluders),
 * never two half-shadows whose product reads as a light ring.
 * How to change safely: keep the fade endpoints tied to splitM[2], farFadeM and SUN_MARGIN_M. */
import * as THREE from 'three';
import { texture, float, vec2, vec4, step, mix, smoothstep, length, fract, max,
  cameraPosition, cameraViewMatrix } from 'three/tsl';
import { sceneUniform } from '../shared/sceneUniform';
import type { Node } from 'three/webgpu';
import { urlParam } from '../../core/urlQuery';
import { REAL_V1 } from '../../config/realism';

const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
blank.needsUpdate = true;
const blankV = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
blankV.needsUpdate = true;
const shadeTex = texture(blank);
const vistaTex = texture(blankV);
/** Read once: one A/B switch for the whole page, not a per-frame uniform toggle. */
const disabled = urlParam('farShade') === '0';
const dbgOn = sceneUniform(urlParam('farShadeDbg') === '1' ? 1 : 0);
const on = sceneUniform(0);
const origin = sceneUniform(new THREE.Vector2());
const invSize = sceneUniform(1);
const vOrigin = sceneUniform(new THREE.Vector2());
const vInvSize = sceneUniform(1);
const vStrength = sceneUniform(1);
const vistaOn = sceneUniform(0);
/** Near->vista crossfade band as a fraction of the near half-square (FLY CP1: wide, so a
 *  near recentre changes detail only; near-only keeps the original narrow edge fade). */
const vistaBlend = REAL_V1.shadow.vistaShade.blend;
const fadeA = sceneUniform(1e9);
const fadeB = sceneUniform(1e9 + 1);
/** The cascade fades OUT by view depth over [split2 - farFadeM, split2] (shadowTsl); the map
 *  fades IN over the same band, so no ground is left with neither shadow. */
const sh = REAL_V1.shadow, viewA = float(sh.splitM[2] - sh.farFadeM);

export const farShadeMap = {
  /** Bake result bounds (world XZ), size in metres, and crossfade distances. */
  set(t: THREE.Texture, minXZ: THREE.Vector2, sizeM: number, fa: number, fb: number): void {
    if (disabled) return;
    shadeTex.value = t;
    origin.value.copy(minXZ);
    invSize.value = 1 / sizeM;
    fadeA.value = fa;
    fadeB.value = fb;
    on.value = 1;
  },
  /** FLY CP1: world-anchored vista map bounds/strength; sampled under the near map. */
  setVista(t: THREE.Texture, minXZ: THREE.Vector2, sizeM: number, strength: number): void {
    if (disabled) return;
    vistaTex.value = t;
    vOrigin.value.copy(minXZ);
    vInvSize.value = 1 / sizeM;
    vStrength.value = strength;
    vistaOn.value = 1;
    on.value = 1;
  },
  /** Sample the baked shade at a world XZ; 1 inside the cascade reach or off the maps. */
  term(world: Node<'vec3'>): Node<'float'> {
    const uv = world.xz.sub(origin).mul(invSize);
    const ef = REAL_V1.shadow.farShade.edgeFade;
    // Chebyshev distance from the near map centre (0 centre, 1 square edge). One bounds
    // mask and one fade: the edge starts at 1-edgeFade for near-only, at 1-blend when the
    // vista takes over outside (FLY CP1: wide band, so a near recentre changes detail only).
    const e = uv.x.mul(2).sub(1).abs().max(uv.y.mul(2).sub(1).abs());
    const bounds = step(float(0), uv.x).mul(step(uv.x, float(1)))
      .mul(step(float(0), uv.y)).mul(step(uv.y, float(1)));
    const edgeStart = mix(float(1 - ef), float(1 - vistaBlend), vistaOn);
    const inside = bounds.mul(float(1).sub(smoothstep(edgeStart, float(1), e)));
    // On whichever comes first: the cascade fading out by VIEW DEPTH (from the air the ground is
    // past the cascade long before it is 160 m away horizontally), or the casters running out by
    // horizontal reach (wide-angle screen edges). Horizontal alone left trees with no shadow.
    const depth = cameraViewMatrix.mul(vec4(world, 1)).z.negate();
    // On at split2 - 2*farFadeM, fully on by split2 - farFadeM (where the cascade
    // starts to fade); no 25 %-lit product band between the two.
    const w = max(smoothstep(float(sh.splitM[2] - 2 * sh.farFadeM), viewA, depth),
      smoothstep(fadeA, fadeB, length(world.xz.sub(cameraPosition.xz))));
    // 4 taps half a texel apart: a crown is only ~10 texels wide, and one bilinear tap showed
    // each texel as a stair step from the air.
    const t = float(0.5 / REAL_V1.shadow.farShade.px);
    const tap = (dx: number, dy: number): Node<'float'> =>
      shadeTex.sample(vec2(uv.x.add(t.mul(dx)), uv.y.add(t.mul(dy)))).r as unknown as Node<'float'>;
    const s = tap(-1, -1).add(tap(1, -1)).add(tap(-1, 1)).add(tap(1, 1)).mul(0.25);
    // FLY CP1: near detail inside its square, world-anchored vista outside. The near map's
    // edge-fade band crossfades between them (width = vistaShade.blend when vista is live).
    const vuv = world.xz.sub(vOrigin).mul(vInvSize);
    const sv = vistaTex.sample(vuv).r as unknown as Node<'float'>;
    // it ends softly at its own border: past it the last texels would be drawn out into stripes
    const ve = vuv.x.mul(2).sub(1).abs().max(vuv.y.mul(2).sub(1).abs());
    const base = mix(float(1), sv, vStrength.mul(vistaOn).mul(float(1).sub(smoothstep(float(0.94), float(0.99), ve))));
    const s2 = mix(base, s, inside);
    const lit = mix(float(1), s2, on.mul(w));
    // ?farShadeDbg=1 paints the U axis so the bake camera's row orientation is visible.
    return mix(lit, fract(uv.x), dbgOn);
  },
};
