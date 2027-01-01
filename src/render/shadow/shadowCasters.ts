/* shadowCasters.ts - who draws into the sun's depth maps (SHADING.md §4).
 * Purpose: a caster system registers a PROVIDER (its meshes change as cells stream, so the
 * system hands over an iterator, never a list) and a factory that makes the depth variant of
 * a main material once (cached per main material: a mesh's material is swapped to the depth
 * variant for the sun's pass and back right after, so the swap must be allocation-free in
 * steady state).
 * Inputs: nothing at import; `registerCaster` is called by each caster system at init.
 * Outputs: `castersFor(cascade)` for shadowSystem.render, and the shared depth material.
 * Invariants: the depth material SHARES the main material's uniform object by reference (the
 * one `U` every material spreads), so a vertex shader that reads `uTime` or `uWind` still
 * animates in the depth map - a shadow of a still tree is a bug the cache would cause if the
 * uniforms were cloned. `colorWrite: false` because the target has no colour attachment in
 * use; `DoubleSide` because a single-sided leaf card would vanish when the sun is behind it.
 * The layer is one bit (SHADOW_LAYER) and a caster is switched on per cascade by a bitmask,
 * so a system that only matters near (grass, CP1.6) costs nothing in cascade 2.
 * How to change safely: register once per system, never per frame. A caster leaves the list only when
 * its `owner` is disposed (the player went to another place): its meshes must be out of the scene by
 * then, or they are drawn with their MAIN material into a depth map. To hide one, yield nothing. `?cascMask` is a debug-only read-once
 * arm (FLY CP2 diagnosis), default ALL_CASCADES. */
import * as THREE from 'three';
import { urlParam } from '../../core/urlQuery';

/** The one layer bit the sun's cameras look at. Objects keep layer 0 as well, so they are
 * still drawn by the main camera while they cast. */
export const SHADOW_LAYER = 7;

/** The cascades `shadowSystem` builds: one per entry of `REAL_V1.shadow.splitM`. Structural
 * (changing it means a new cascade in the system), so it is a name here, not a tunable. */
export const CASCADE_COUNT = 3;

/** A caster's `cascades` value meaning "draw into every cascade" (bit i = cascade i). A
 * caster that only matters near - the grass of CP1.6 - hands over `1 << 0` instead and pays
 * nothing in the two far passes. */
export const ALL_CASCADES = (1 << CASCADE_COUNT) - 1;

/** Debug A/B arm (FLY CP2): `?cascMask=<0..7>` keeps only casters whose `cascades` share a
 *  bit with the mask, so a shot pair can attribute a shade difference to cascade 0 (1),
 *  cascades 1-2 (6) or none (0). Read once at import; absent/invalid = ALL_CASCADES. */
const CASC_MASK = (() => {
  const raw = urlParam('cascMask');
  if (raw === null || raw.trim() === '') return ALL_CASCADES;
  const v = Number.parseInt(raw, 10);
  return Number.isFinite(v) && v >= 0 && v <= ALL_CASCADES ? v : ALL_CASCADES;
})();

/** Bitmask of everything but the far map. CP1.4 handed the crowns and shrubs this value on
 * the argument that cascade 2 reaches the horizon at 0.42 m per texel, where a crown's shadow
 * is a few pixels of dapple - but a mesh tree lives to 80 m, so between the 40 m seam and its
 * own lod hand-over it cast NOTHING and its shadow POPPED IN at the seam. CP1.5 (planner
 * 14:30) moved the tree and shrub lods to `ALL_CASCADES` to close that; nothing uses this
 * constant today, and it stays as the near-only end of the scale for a caster that dies
 * before the first seam (the grass of CP1.6 uses `1 << 0`, nearer still). */
export const NEAR_CASCADES = ALL_CASCADES >> 1;

/** Every cascade but the one under your feet (bit 0 cleared): the range of a lod that only
 * EXISTS far away. An impostor billboard replaces a tree at 80 m, so drawing it into the 10 m
 * map spends a 2048^2 pass on silhouettes the near map has no business resolving, while the
 * 40-160 m map is exactly where that tree is (CP1.5). */
export const FAR_CASCADES = ALL_CASCADES & ~1;

export interface Caster {
  /** The meshes to draw, evaluated every pass (cells stream in and out). */
  provider: () => Iterable<THREE.Mesh>;
  /** The depth variant of one main material, made once and cached by `depthMaterialFor`.
   *  GLSL ShaderMaterial on WebGL; NodeMaterial on WebGPU (both are plain `.material`
   *  assignments, so one Caster interface serves both backends). */
  depthFor: (main: THREE.Material) => THREE.Material;
  /** Bitmask: 1 = cascade 0, 2 = cascade 1, 4 = cascade 2. */
  cascades: number;
}

const casters: Caster[] = [];

/** What fires 'dispose' when a caster's meshes are gone for good: its geometry or its depth material. */
interface Owner { addEventListener(type: 'dispose', listener: () => void): void }

export function registerCaster(c: Caster, owner?: Owner): void {
  casters.push(c);
  owner?.addEventListener('dispose', () => { const i = casters.indexOf(c); if (i >= 0) casters.splice(i, 1); });
}
// FLY CP2 probe (?bench=1 only): the live caster list for page-side diffing.
if (urlParam('bench') === '1') (globalThis as { shcProbe?: () => Caster[] }).shcProbe = () => casters;

/** R8b: casters drawn once into the static forest sun map, not into the per-frame cascades. */
const staticCasters: Caster[] = [];
export function registerStaticCaster(c: Caster): void { staticCasters.push(c); }
export function staticCastersFor(): readonly Caster[] { return staticCasters; }

/** The casters that matter for one cascade index (0..2). */
export function castersFor(cascade: number): Caster[] {
  return casters.filter((c) => ((c.cascades & CASC_MASK) >> cascade) & 1);
}

/** The depth variant of `main`, or the cached one. `frag` is the depth-only fragment shader
 * (a bare `gl_FragColor` write, or a discard for a cutout card) and `extraDefines` carries
 * what the vertex shader needs to place the vertices where the main one puts them. */
export function depthMaterialFor(
  main: THREE.ShaderMaterial,
  cache: Map<THREE.Material, THREE.ShaderMaterial>,
  frag: string,
  extraDefines: Record<string, string>
): THREE.ShaderMaterial {
  let m = cache.get(main);
  if (!m) {
    m = new THREE.ShaderMaterial({
      vertexShader: main.vertexShader,
      fragmentShader: frag,
      defines: { ...main.defines, SHADOW_PASS: '', ...extraDefines },
      uniforms: main.uniforms, // SHARED by reference: the depth pass must animate with the main one
      side: THREE.DoubleSide,
      colorWrite: false
    });
    cache.set(main, m);
  }
  return m;
}
