/* landLookTsl.ts - what a place gives its ground besides scans: far gullies, turf colours, sand colours.
 * Purpose: one home for the region's colour profile (config/habitat/regions.ts GroundLook.colours) and its rain
 *   gullies (world/earth/rills.ts) on the GPU.
 * Inputs: the habitat's row, the live ground window. Outputs: applyLandColours, ashPaintTsl, showRills (call each frame, cheap),
 *   showShade, showFar, hideFar, hillShadeTsl, rillTsl, turfTintTsl (blades and painted turf share it), farWoodTsl, sandColours.
 * Invariants: white turf and no gullies = the home country, pixel for pixel. Blades and the far turf must read the
 *   same tint, or a ring shows where one hands over to the other.
 * How to change safely: colours belong in the habitat's row, never here. */
import * as THREE from 'three';
import { clamp, float, int, mix, sampler, smoothstep, texture, uniform, vec3, wgsl, wgslFn } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { LandColours } from '../../config/habitat/regions';
import { WORLD_REACH } from '../../lod/worldReach';
import type { DemMap } from '../../world/dem/demMap';
import { RILL_GRID, RILL_STEP_M, type Square } from '../../world/earth/rills';
import { FAR_SCALE } from '../../world/earth/farRills';
import rillSrc from '../../shaders/ground/groundRill.wgsl?raw';
import { GROUND_NOISE_WGSL } from './groundNoiseWgsl';
import grooveSrc from '../../shaders/ground/rillGroove.wgsl?raw';
import colourSrc from '../../shaders/ground/rillColour.wgsl?raw';

/** Depth of the gullies and shade of the hills (world/earth/sunShade.ts): layer 0 the fine window, layer 1 the far country (farRills.ts).
 * Filtered from the start: three.js leaves the sampler out of a shader built over an unfiltered texture. */
function rillMap(n: number): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(new Uint8Array(n * n * 4), n, n, 2);
  t.format = THREE.RGFormat;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
let map: THREE.DataArrayTexture | null = null, shown: Uint8Array | null = null;
const rillTex = texture(rillMap(1)), rillAt = uniform(new THREE.Vector4()), rillSee = uniform(new THREE.Vector3()), hillK = uniform(0);
const farAt = uniform(new THREE.Vector4()), farSee = uniform(new THREE.Vector2());
const green = uniform(new THREE.Vector3(1, 1, 1)), dry = uniform(new THREE.Vector3(1, 1, 1)), bare = uniform(new THREE.Vector3());
/** Height, m, over which a volcano is bare ash: too high and too fresh for turf. */
const ashFrom = uniform(1e6);
export const ashPaintTsl = (y: Node<'float'>): Node<'float'> =>
  smoothstep(ashFrom as unknown as Node<'float'>, (ashFrom as unknown as Node<'float'>).add(280), y);

/** Columns: old sand in its dark and light sheets, fresh ash. */
export const sandColours = uniform(new THREE.Matrix3());

export function applyLandColours(c: LandColours, ashFromM = 1e6, grassTall = 1): void {
  tall.value = grassTall;
  ashFrom.value = ashFromM;
  (green.value as THREE.Vector3).set(...c.turfGreen);
  (dry.value as THREE.Vector3).set(...c.turfDry);
  (woods.value as THREE.Vector3).set(...c.farWood);
  (steep.value as THREE.Vector3).set(...c.steepTurf);
  (bare.value as THREE.Vector3).set(...c.ribEdge);
  (sandColours.value as THREE.Matrix3).fromArray([...c.sandDark, ...c.sandLight, ...c.ash]);
}

/** Gullies are drawn to `seen` metres from the eye: never past the window's border, and further only at GROW_MPS,
 * so the ground a new window adds fades in from near to far. */
const GROW_MPS = 450, HALF_M = (RILL_GRID.n * RILL_GRID.cellM) / 2;
let seen = 0, seenMs = 0;
function seeRills(r: Square, x: number, z: number): void {
  const now = performance.now(), dt = Math.min(0.1, (now - seenMs) / 1000), most = r.half - Math.max(Math.abs(x - r.x), Math.abs(z - r.z));
  seen = most < 0 ? 0 : seen === 0 ? most : Math.min(most, seen + GROW_MPS * dt);
  seenMs = now;
  (rillSee.value as THREE.Vector3).set(x, z, seen);
}

/** Share of the hills' shade gained a frame when it first arrives. */
const FADE_IN = 0.015;
let shaded = false;
function put(picture: Uint8Array, layer: 0 | 1): void {
  if (map) map.addLayerUpdate(layer); else { map = rillMap(RILL_GRID.n); rillTex.value = map; }
  (map.image.data as Uint8Array).set(picture, layer * picture.length);
  map.needsUpdate = true;
}
/** The far country's gullies round a centre; they come in over FAR_IN frames. */
const FAR_IN = 120;
export function showFar(picture: Uint8Array, at: { cx: number; cz: number }): void {
  put(picture, 1);
  const span = FAR_SCALE * RILL_GRID.n * RILL_GRID.cellM;
  (farAt.value as THREE.Vector4).set(at.cx, at.cz, 1 / span, 255 * RILL_STEP_M * FAR_SCALE);
  (farSee.value as THREE.Vector2).y = span / 2;
}
export function hideFar(): void { (farAt.value as THREE.Vector4).set(0, 0, 0, 0); (farSee.value as THREE.Vector2).set(0, 0); }
/** The same gullies under another sun. */
export function showShade(picture: Uint8Array): void { put(picture, 0); shaded = true; }

export function showRills(dem: DemMap | null, eye: { x: number; z: number }): void {
  const r = dem?.land?.rills ?? null;
  if (r) seeRills(dem?.at?.cut ?? { x: r.cx, z: r.cz, half: HALF_M }, eye.x, eye.z); else seen = 0;
  const f = farSee.value as THREE.Vector2;
  if (f.y > 0) f.x = Math.min(1, f.x + 1 / FAR_IN);
  hillK.value = shaded ? Math.min(1, hillK.value + FADE_IN) : 0;
  if ((r?.cells ?? null) === shown) return;
  shown = r?.cells ?? null;
  if (!r?.picture) { shaded = false; (rillAt.value as THREE.Vector4).set(0, 0, 0, 0); return; }
  put(r.picture, 0);
  // the first window of a journey comes without shade
  if (dem?.at?.cut) shaded = false;
  (rillAt.value as THREE.Vector4).set(r.cx, r.cz, 1 / (RILL_GRID.n * RILL_GRID.cellM), 255 * RILL_STEP_M);
}

/** Shade 0..1 the hills cast at a point of the ground; all that stands there reads it at its foot. */
export function hillShadeTsl(xz: Node<'vec2'>, vertexStage: boolean): Node<'float'> {
  const at = rillAt as unknown as Node<'vec4'>, see = rillSee as unknown as Node<'vec3'>;
  const read = (c: Node<'vec4'>, layer: number): Node<'vec4'> => {
    const s = rillTex.sample(xz.sub(c.xy).mul(c.z).add(0.5)).depth(int(layer));
    return (vertexStage ? s.level(float(0)) : s) as unknown as Node<'vec4'>;
  };
  const far = farAt as unknown as Node<'vec4'>, k = farSee as unknown as Node<'vec2'>;
  const near = float(1).sub(smoothstep(float(0.75), float(1), xz.sub(see.xy).length().div(see.z.max(1))));
  const rim = float(1).sub(smoothstep(float(0.88), float(0.98), xz.sub(far.xy).length().div(k.y.max(1))));
  return mix(read(far, 1).y.mul(k.x).mul(rim), read(at, 0).y.mul(hillK), near);
}

const rillFn = wgslFn(rillSrc, [wgsl(grooveSrc, [GROUND_NOISE_WGSL])]) as unknown as (a: Record<string, unknown>) => Node<'mat4'>;
const colourFn = wgslFn(colourSrc) as unknown as (a: Record<string, unknown>) => Node<'vec3'>;
/** What the gullies add at a point: see shaders/ground/groundRill.wgsl. */
export interface RillLook { readonly main: Node<'vec4'>; readonly groove: Node<'vec4'> }
export function rillTsl(world: Node<'vec3'>, n: Node<'vec3'>, viewZ: Node<'float'>, ash: Node<'float'>): RillLook {
  const args = { t: rillTex, s: sampler(rillTex), at: rillAt, see: rillSee, farAt, farK: farSee, p: world, n, viewZ, ash };
  const m = rillFn(args).toVar() as unknown as { element(i: number): Node<'vec4'> };
  return { main: m.element(0), groove: m.element(1) };
}
/** The ground's colour with dry ribs, bare edges and dark beds; `wood` = share of trees. */
export const rillColourTsl = (col: Node<'vec3'>, r: RillLook, wood: Node<'float'>, viewZ: Node<'float'>): Node<'vec3'> =>
  colourFn({ col, rill: r.main, groove: r.groove, wood, viewZ, dry, bare });

/** Height of the ground's normal from scrub-dark to plain turf: 41 to 26 degrees. */
const STEEP_UP = [0.755, 0.9] as const, steep = uniform(new THREE.Vector3(1, 1, 1));
/** Factor on the turf's own colour; `paint` as landPaintTsl: savanna lies between none and open sand; `up` = the ground normal's y. */
export const turfTintTsl = (paint: Node<'float'>, up: Node<'float'>): Node<'vec3'> =>
  mix(green as unknown as Node<'vec3'>, dry as unknown as Node<'vec3'>, smoothstep(float(0.04), float(0.2), paint))
    .mul(mix(steep as unknown as Node<'vec3'>, vec3(1, 1, 1), smoothstep(float(STEEP_UP[0]), float(STEEP_UP[1]), up)));
/** Factor on the height of our blades: full on gentle ground, none on steep walls. */
const tall = uniform(1);
export const bladeTallTsl = (up: Node<'float'>): Node<'float'> =>
  mix(float(1), tall as unknown as Node<'float'>, smoothstep(float(0.84), float(0.95), up));
/** Factor on land past the last trees, which fade out in the same stretch. */
const woods = uniform(new THREE.Vector3(1, 1, 1));
export const farWoodTsl = (viewZ: Node<'float'>): Node<'vec3'> =>
  mix(vec3(1, 1, 1), woods as unknown as Node<'vec3'>, smoothstep(float(WORLD_REACH.forest * 0.8), float(WORLD_REACH.forest * 1.5), viewZ));
/** The field map's paint byte (128 = none) as -1..1. */
export const paintOf = (byte: Node<'float'>): Node<'float'> => clamp(byte.mul(255).sub(128).div(127), -1, 1);
