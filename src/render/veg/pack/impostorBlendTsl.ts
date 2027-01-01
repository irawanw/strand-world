/* impostorBlendTsl.ts (K5) - the standard octahedral impostor draw: 3-view blend + one parallax step.
 * Reference: Brucks' octahedral impostors / UE ImpostorBaker, agargaro octahedral-impostor (three.js):
 *   the pixel blends the THREE baked views around the eye direction with their barycentric weights
 *   (no dither pick: stable while flying), each view sampled at the ray's hit on the view's own
 *   depth (one fixed-point parallax step - no 40-step march), and the leaf coverage is cut at the
 *   per-mip threshold the bake measured (coverageThresholds: no dots, no new sky holes far away).
 * Lighting: impShadeSpread = the stand mesh's shadeTree (impShadeTree's core) averaged over the filtered
 *   normal's spread (4 sigma points; see impostorLight.glsl).
 * Placement: the mesh's yaw convention (lib/vegPlace.glsl x' = c x - s z, z' = s x + c z).
 * Inputs: the GLSL impostor's uniform bag (atlases, uGrid, uExtent, uAtlasPx, uRadius, uShade, uTint,
 *   uAux, uCovThr = the pack meta's covThr), optional atlas arrays (K2: iLayer picks the layer;
 *   E1: an 8 x layers covThr table gives each layer its own per-mip cut).
 * Outputs: a MeshBasicNodeMaterial with a per-draw sync hook (userData.tslSync).
 * Switch: `?imp3=1` (A/B against the march material in the same build).
 * How to change safely: run tools lab95 (outline/colour/ants/sky) and flick before and after. */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import * as T from 'three/tsl';
import * as MATH from './impostorTslMath';
import { bindable, valueNodes } from '../../shared/tslUniformValue';
import * as LIGHT from '../../shared/impostorLightTsl';
import type { AtlasArrays } from './atlasArray';
import { addCrownUniforms } from './impostorMaterialTsl';
import { REAL_V1 } from '../../../config/realism';
import { CANOPY_V1, FAR_CROWN_SUN_V1, MESH_LEAF_V1, canopyOn } from '../../../config/canopy';
import { VEG_AA_V1 } from '../../../config/vegAa';
import { TERRAIN_TSL } from '../../tsl/terrainSharedTsl';
import { sunShadowAtTsl } from '../../tsl/shadowTsl';
import { forestShadeMap } from '../../shadow/forestShadeMap';
import { farShadeMap } from '../../shadow/farShadeMap';
import { ptShadeSpread, type PtLeafLook, type PtLeafNodes } from './impostorPtLight';
import { crownTintTsl } from '../../../veg/pt/crownTintTsl';
import { arrivalTsl } from '../../tsl/arrivalTsl';
import { cloudShadowAtTsl } from '../../tsl/cloudShadowTsl';
import { terrainLightRatioAt } from '../../tsl/slopeKeyTsl';

/** Structural TSL node view (the upstream .d.ts is stricter than the runtime node graph). */
interface N {
  x: N; y: N; z: N; w: N; a: N; b: N; rgb: N; rg: N; xy: N;
  mul(v: unknown): N; div(v: unknown): N; add(v: unknown): N; sub(v: unknown): N; negate(): N; dot(v: unknown): N;
  assign(v: unknown): void; addAssign(v: unknown): void; toVar(name?: string): N;
  lessThan(v: unknown): N; lessThanEqual(v: unknown): N; greaterThan(v: unknown): N;
  sample(uv: unknown): N; depth(l: unknown): N; level(l: unknown): N;
}
type Fx = (...args: unknown[]) => N;
type QF = Record<'float' | 'vec2' | 'vec3' | 'vec4' | 'varying' | 'attribute' | 'If' | 'Discard' | 'cos' | 'sin'
  | 'normalize' | 'clamp' | 'min' | 'max' | 'floor' | 'select' | 'mix' | 'abs' | 'log2' | 'dFdx' | 'dFdy' | 'cross' | 'dot' | 'exp2'
  | 'smoothstep' | 'texture' | 'length', Fx> & Record<'positionLocal' | 'cameraPosition' | 'screenCoordinate' | 'cameraViewMatrix'
  | 'cameraProjectionMatrix' | 'depth', N>;
const Q = T as unknown as QF;
/** Alpha-to-coverage for the blend impostor's cut: on whenever the scene target has MSAA
 *  (REAL_V1.post.msaaSamples > 0, as GRASS_A2C); ?impA2C=0 is the A/B escape. */
const IMP_A2C = REAL_V1.post.msaaSamples > 0
  && (typeof location === 'undefined' || new URLSearchParams(pageSearch()).get('impA2C') !== '0');
/** Every PT tree pack is baked at 25 m height with radius 0.6 x height (ptImpostorBake R). */
const PT_PACK_RADIUS_M = 15;
/** ?impOldLight=1 (A/B): the far crowns before 12-31 - no sun shadow, their own colour numbers. */
export const IMP_OLD_LIGHT = typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('impOldLight') === '1';
const FN = T.Fn as unknown as (cb: () => N) => () => N;
const f = (v: number): N => Q.float(v);
const { hemiOctEncode, hemiOctDecode, frameRight, impBayer, anyOutOfFrame } =
  MATH as unknown as Record<'hemiOctEncode' | 'hemiOctDecode' | 'frameRight'
    | 'impBayer' | 'anyOutOfFrame', Fx>;

/** PT.10f: frameUV/atlasUVLod for THIS pack, as plain node builders closing over
 * the material's own PackU nodes. The shared MATH versions read module-global
 * uExtent/uGrid/uAtlasPx (and an extra Fn argument did not reliably reach them
 * when the 3-arg march path had already built the same Fn) - ground quads then
 * sampled with the oak's extent and smeared the plant over the whole frame.
 * Plain builders called inside colour()'s Fn close over `pu` directly, the
 * same pattern as pu.uRadius/pu.hole. Maths identical to impostorTslMath.ts. */
const frameUVP = (p: N, r: N, u: N, ext: N): N =>
  Q.vec2(Q.dot(p, r), Q.dot(p, u)).div(f(2).mul(ext)).add(0.5);
const atlasUVLodP = (cell: N, uv: N, lod: N, grid: N, px: N): N => {
  const pad = Q.exp2(lod).mul(0.5).mul(grid).div(px);
  return cell.add(Q.clamp(uv, Q.vec2(pad), Q.vec2(f(1).sub(pad)))).div(grid);
};
const L = LIGHT as unknown as Record<'impShadeSpread' | 'vegAtmosphere', Fx>;

export function imp3On(): boolean {
  return typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('imp3') === '1';
}

/** PT.10f: the per-pack uniforms, PER MATERIAL. They were module-global nodes
 * shared by every impostor field: makeSync wrote each mesh's bag into them in
 * onBeforeRender, but WebGPU uploads a shared uniform node once per frame, so
 * every field drew with the LAST synced pack's radius/cut/grid - ground plants
 * framed with the oak's ~15 m radius filled their whole quad (black squares),
 * oaks framed with a plant's 0.3-2 m radius fell out of frame and vanished.
 * Fresh nodes per material (the near-hole pattern) fix both: makeSync writes
 * each bag into its own material's nodes, so per-draw refresh (still needed -
 * callers write uShade/uTint after creation) stays isolated. */
export interface PackU {
  uRadius: N; uShade: N; uTint: N; uCovA: N; uCovB: N;
  uGrid: N; uExtent: N; uAtlasPx: N; hole: N;
  /** a PT tree pack's leaf look (PtLeafLook), per material like the rest */
  uLeafMeanAo: N; uLeafMeanRough: N;
}
/** One material's own values (the TextureNode bases are switched with them, see sharedPackU). */
interface PackVals { u: Record<keyof PackU, { value: unknown }>; tex: readonly THREE.Texture[] }
/** 12-31 (user: "make sure moving position is seamless no big task"): the ground species draw the SAME
 *  shader, but each built its own node graph - 500-800 ms of main thread per species, in play. One graph
 *  now serves every single-pack material; its nodes read the values of the material being drawn
 *  (NodeFrame.material, refreshed per object before the bindings upload). A new species costs no build.
 *  Textures hang on uGrid's hook: TextureNode.setup() resets a TextureNode's own updateType. */
function sharedPackU(bases: readonly N[]): PackU {
  const pu = makePackU();
  const valsOf = (fr: { material?: THREE.Material | null }): PackVals | undefined => fr.material?.userData.packVals as PackVals | undefined;
  for (const k of Object.keys(pu) as (keyof PackU)[]) {
    const node = pu[k] as unknown as { onObjectUpdate(cb: (fr: { material?: THREE.Material | null }) => unknown): void };
    node.onObjectUpdate((fr) => {
      const v = valsOf(fr);
      if (v && k === 'uGrid') bases.forEach((b, i) => { (b as unknown as { value: THREE.Texture }).value = v.tex[i]!; });
      return v?.u[k].value;
    });
  }
  return pu;
}
interface SharedGraph { position: N; colour: N }
const sharedGraphs = new Map<string, SharedGraph>();
/** The one graph for a (groundShade, tree or not) pair; built from the first material's textures. */
function sharedGraph(tex: readonly [THREE.Texture, THREE.Texture, THREE.Texture], groundShade: boolean, ptLeaf: PtLeafLook | null): SharedGraph {
  const key = `${groundShade}|${ptLeaf !== null}`;
  let g = sharedGraphs.get(key);
  if (!g) {
    const bases = [Q.texture(tex[0]), Q.texture(tex[1]), Q.texture(tex[2])] as const;
    const pu = sharedPackU(bases);
    g = { position: position(false, ptLeaf !== null, pu.uRadius), colour: colour(...bases, false, null, makeCovCut(undefined, pu), pu, groundShade,
      ptLeaf ? { ao: pu.uLeafMeanAo as never, rough: pu.uLeafMeanRough as never } : null) };
    sharedGraphs.set(key, g);
  }
  return g;
}
function makePackU(): PackU {
  return {
    uRadius: T.uniform(1), uShade: T.uniform(1), uTint: T.uniform(new THREE.Vector3(1, 1, 1)),
    uCovA: T.uniform(new THREE.Vector4(0.5, 0.5, 0.5, 0.5)), uCovB: T.uniform(new THREE.Vector4(0.5, 0.5, 0.5, 0.5)),
    uGrid: T.uniform(8), uExtent: T.uniform(1.05), uAtlasPx: T.uniform(2048),
    hole: T.uniform(new THREE.Vector2(-2, -1)), uLeafMeanAo: T.uniform(1), uLeafMeanRough: T.uniform(1)
  } as unknown as PackU;
}
/** The same defaults as plain values: what a material on the shared graph owns. */
function packValues(): PackVals['u'] {
  return {
    uRadius: { value: 1 }, uShade: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) },
    uCovA: { value: new THREE.Vector4(0.5, 0.5, 0.5, 0.5) }, uCovB: { value: new THREE.Vector4(0.5, 0.5, 0.5, 0.5) },
    uGrid: { value: 8 }, uExtent: { value: 1.05 }, uAtlasPx: { value: 2048 }, hole: { value: new THREE.Vector2(-2, -1) },
    uLeafMeanAo: { value: 1 }, uLeafMeanRough: { value: 1 }
  };
}
/** PT.10L near hole (world metres, 3D eye distance), PER MATERIAL in
 * mat.userData.nearHole: the impostor is fully discarded inside x, dithers in over
 * x..y, solid past y. The PT tree field sets it (its mesh pool owns every tree
 * inside the mesh radius); ground-plant fields keep the default (-2,-1) = no hole. */
/** Mip bias for every blend impostor (world-constant, so one shared node is correct). A small
 *  positive bias reads coarser, smoother coverage: fewer isolated leaf holes that crawl when the
 *  camera moves (user 12-14 "dots moving"). ?impLodBias=<f> for A/B. */
const LOD_BIAS_Q = typeof location === 'undefined' ? null : new URLSearchParams(pageSearch()).get('impLodBias');
export const impostorLodBias = T.uniform(LOD_BIAS_Q !== null && Number.isFinite(Number(LOD_BIAS_Q)) ? Number(LOD_BIAS_Q) : 0);
/** FLY CP12-A: [sharp start, full soft] mip levels. Live config values written on every
 *  draw sync so the debug panel moves the coverage cut without a reload. */
const impSoftLod = T.uniform(new THREE.Vector2(VEG_AA_V1.impSoftLod[0], VEG_AA_V1.impSoftLod[1]));
export function setImpostorNearHole(mat: THREE.Material, x: number, y: number): void {
  (mat.userData.nearHole as { value: THREE.Vector2 } | undefined)?.value.set(x, y);
}
const vLocal = Q.varying(Q.vec3(), 'k5Local'), vCam = Q.varying(Q.vec3(), 'k5Cam');
const vOrigin = Q.varying(Q.vec3(), 'k5Origin'), vYaw = Q.varying(Q.float(), 'k5Yaw');
const vScale = Q.varying(Q.float(), 'k5Scale'), vKeep = Q.varying(Q.float(), 'k5Keep'), vLayer = Q.varying(Q.float(), 'k5Layer');
const vCloudKey = Q.varying(Q.float(), 'k5CloudKey');
const vSlopeRatio = Q.varying(Q.float(), 'k5SlopeRatio');
/** 0..1 per plant, from the vertex stage: an interpolated origin is a hair off from pixel to pixel, which the hash blew up into stripes. */
const vLuck = Q.varying(Q.float(), 'k5Luck');

/** Local -> world with the MESH's yaw: x' = c x - s z, z' = s x + c z. */
const toWorld = (p: N, c: N, s: N, sc: N, o: N): N => {
  const q = p.mul(sc);
  return Q.vec3(c.mul(q.x).sub(s.mul(q.z)).add(o.x), q.y.add(o.y), s.mul(q.x).add(c.mul(q.z)).add(o.z));
};
const rotDir = (n: N, c: N, s: N): N => Q.vec3(c.mul(n.x).sub(s.mul(n.z)), n.y, s.mul(n.x).add(c.mul(n.z)));

/** A picture hangs at its plant's middle: `radius` below it the foot, from where a late one grows (arrivalTsl). */
function position(array: boolean, cloudKeyOn: boolean, radius: N): N {
  const grown = arrivalTsl() as unknown as N;
  return FN(() => {
    const full = Q.attribute('iScale', 'float'), sc = full.mul(grown), yaw = Q.attribute('iYaw', 'float');
    const origin = Q.attribute('iOrigin', 'vec3').sub(Q.vec3(0, radius.mul(full.sub(sc)), 0));
    const tk = Q.sin(Q.dot(Q.vec2(origin.x, origin.z) as never, Q.vec2(12.9898, 78.233))).mul(f(43758.5453)).toVar();
    vLuck.assign(tk.sub(Q.floor(tk)));
    vLocal.assign(Q.positionLocal); vOrigin.assign(origin); vYaw.assign(yaw); vScale.assign(sc);
    if (cloudKeyOn) {
      vCloudKey.assign(Q.float(1).sub(cloudShadowAtTsl(Q.vec2(origin.x, origin.z) as never, true, origin.y as never) as unknown as never));
      vSlopeRatio.assign(terrainLightRatioAt(Q.vec2(origin.x, origin.z) as never, Q.cameraPosition as never) as unknown as never);
    }
    vKeep.assign(Q.attribute('iKeep', 'float'));
    if (array) vLayer.assign(Q.attribute('iLayer', 'float'));
    const c = Q.cos(yaw), s = Q.sin(yaw), rel = Q.cameraPosition.sub(origin);
    // inverse of toWorld: x = c X + s Z, z = -s X + c Z
    vCam.assign(Q.vec3(c.mul(rel.x).add(s.mul(rel.z)), rel.y, s.negate().mul(rel.x).add(c.mul(rel.z))).div(sc));
    return toWorld(Q.positionLocal, c, s, sc, origin);
  })();
}

type Cut = (lod: N) => N;

/** Per-mip coverage cut, linearly between the two bracketing levels (covThr from the bake).
 *  Single pack: the two Vector4 uniforms. Atlas array: an 8 x layers R32F table built from every
 *  layer's covThr; the row index is ROUNDED (B1: a raw depth-layer cast truncates 2.9999 to 2). */
function makeCovCut(table: THREE.DataTexture | undefined, pu: PackU): Cut {
  const base: Cut = (lod) => {
    const l = Q.clamp(lod, 0, 7), i = Q.floor(l), t = l.sub(i);
    const at = (k: N): N => Q.select(k.lessThan(4), Q.select(k.lessThan(2), Q.select(k.lessThan(1), pu.uCovA.x, pu.uCovA.y),
      Q.select(k.lessThan(3), pu.uCovA.z, pu.uCovA.w)), Q.select(k.lessThan(6), Q.select(k.lessThan(5), pu.uCovB.x, pu.uCovB.y),
      Q.select(k.lessThan(7), pu.uCovB.z, pu.uCovB.w)));
    return Q.mix(at(i), at(Q.min(i.add(1), f(7))), t);
  };
  if (!table) return base;
  const tex = Q.texture(table), rows = (table.image as { height: number }).height;
  const row = Q.floor(vLayer.add(f(0.5))); // B1: round, never truncate the interpolated layer
  const at = (k: N): N => tex.sample(Q.vec2(k.add(f(0.5)).div(8), row.add(f(0.5)).div(rows))).x;
  return (lod: N): N => {
    const l = Q.clamp(lod, 0, 7), i = Q.floor(l), t = l.sub(i);
    return Q.mix(at(i), at(Q.min(i.add(1), f(7))), t);
  };
}

/** FLY CP4 T1: crown dome normal - blend the baked texel normal toward the crown-centre ->
 *  texel direction, stronger with view distance (domeK -> domeKFar over domeKFarM). Normalized
 *  so the mip-averaged leaf spread cannot wash the dome out at 1 km. */
function canopyDome(nOrig: N, world: N, origin: N, viewZ: N, leaf: N): N {
  const C = CANOPY_V1;
  const k = Q.mix(f(C.domeK), f(C.domeKFar), Q.smoothstep(f(C.domeKFarM[0]), f(C.domeKFarM[1]), viewZ));
  // dome weight follows the leaf fraction: bark keeps its baked normal, partial leaf/bark
  // texels (mip blends) only take the leaf share of the dome so they never crush to black
  const nb = Q.normalize(Q.mix(Q.normalize(nOrig), Q.normalize(world.sub(origin)), k.mul(Q.clamp(leaf, 0, 1))));
  return Q.select(leaf.greaterThan(f(0.02)), nb, nOrig);
}

/** user 12-31 ("in shaded area impostor vs real tree is very different"): the far tree's sun
 *  visibility = the leaf mesh's (ptMaterials makeSunVis): the cascades at the crown surface, lifted
 *  toward the sun by the same metres. The cascades end at splitM[2]; past them the crown shades
 *  itself analytically: Beer-Lambert over the sun ray's path through the crown sphere. */
function crownSunVis(world: N, n: N, origin: N, halfM: N, viewZ: N): N {
  const L = TERRAIN_TSL.keyDir as unknown as N, C = FAR_CROWN_SUN_V1;
  const nSun = Q.select(n.dot(L).lessThan(0), n.negate(), n);
  const near = sunShadowAtTsl(world.add(L.mul(CANOPY_V1.sunShadowLiftM)) as never, nSun as never, viewZ as never, TERRAIN_TSL) as unknown as N;
  const R = Q.max(halfM, f(1e-3)), d = world.sub(origin).div(R), b = d.dot(L);
  const path = T.sqrt(Q.max(b.mul(b).sub(d.dot(d)).add(1), 0) as never) as unknown as N;
  const through = Q.max(path.sub(b).sub(C.freePath), 0);
  const self = Q.mix(f(1), Q.exp2(through.mul(-C.density)), f(REAL_V1.shadow.strength));
  const sh = REAL_V1.shadow;
  return near.mul(Q.mix(f(1), self, Q.smoothstep(f(sh.splitM[2] - sh.farFadeM), f(sh.splitM[2]), viewZ)));
}

/** The leaf mesh's albedo grade and crown AO (ptMaterials makeLeafLightNodes / makeCanopyAO), so one
 *  leaf colour enters the light on both sides of the hand-off. pu.uTint carries the mesh's leafTint. */
function meshLeafGrade(rgb: N, leafTint: N): N {
  const c = rgb.mul(leafTint), lum = c.dot(Q.vec3(0.2126, 0.7152, 0.0722));
  return Q.mix(Q.vec3(lum), c, f(CANOPY_V1.satGain * MESH_LEAF_V1.sat)).mul(f(CANOPY_V1.gain * MESH_LEAF_V1.lift));
}
function crownInnerAO(world: N, origin: N, halfM: N, leaf: N): N {
  const r = Q.length(world.sub(origin)).div(Q.max(halfM, f(1e-3)));
  const inner = Q.mix(f(CANOPY_V1.innerAO), f(1), Q.smoothstep(f(CANOPY_V1.innerAOR[0]), f(CANOPY_V1.innerAOR[1]), r));
  return Q.mix(f(1), inner, Q.clamp(leaf, 0, 1));
}

/** FLY CP4 T1: lower crown darker (leaves under leaves): texel height above the instance
 *  origin (crown centre) over the crown half-height, scaled by the impostor instance scale. */
function canopySelfAO(world: N, origin: N, halfM: N, leaf: N): N {
  const C = CANOPY_V1;
  const hRel = Q.clamp(world.y.sub(origin.y).div(Q.max(halfM, f(1e-3))), -1, 1);
  return Q.mix(f(1), Q.mix(f(C.lowAO), f(1), hRel.mul(0.5).add(0.5)), Q.clamp(leaf, 0, 1));
}

/** FLY CP4 T4: crown-on-crown crease shade - lower-crown outer texels darken where the
 *  CP1 far-shade map marks neighbouring crowns (map has no occluder depth, so the term is
 *  limited to the lower half hRel < 0 and the crown edge |dome.xz| high). */
function canopyCrease(world: N, origin: N, halfM: N, leaf: N): N {
  const C = CANOPY_V1;
  const d = Q.normalize(world.sub(origin));
  const hRel = Q.clamp(world.y.sub(origin.y).div(Q.max(halfM, f(1e-3))), -1, 1);
  const edge = Q.smoothstep(f(0.10), f(0.70), d.x.mul(d.x).add(d.z.mul(d.z))).mul(Q.clamp(hRel.negate(), 0, 1));
  const occ = Q.clamp(f(1).sub(farShadeMap.term(world as never) as unknown as N), 0, 1);
  return f(1).sub(f(C.creaseK).mul(edge).mul(occ).mul(Q.clamp(leaf, 0, 1)));
}

/** FLY CP4 T2: saturation lift around luma (preserves linear luma) then canopy gain. */
function canopyGrade(lit: N): N {
  const C = CANOPY_V1;
  const lum = lit.dot(Q.vec3(0.2126, 0.7152, 0.0722));
  return Q.mix(Q.vec3(lum), lit, f(C.satGain)).mul(f(C.gain));
}

/** tL = DIAGNOSTIC (?impRef=1 on a ?bakeLit=1 pack): show the mesh's own baked lit colour through the
 *  SAME views, weights and parallax instead of relighting - relit vs ref isolates the relight maths. */
function colour(tA: N, tN: N, tX: N, array: boolean, tL: N | null, cut: Cut, pu: PackU, groundShade = false,
  ptLeaf: PtLeafLook | PtLeafNodes | null = null): N {
  const samp = (tex: N, uv: N, lod: N): N => (array ? tex.sample(uv).depth(Q.floor(vLayer.add(0.5))) : tex.sample(uv)).level(lod);
  return FN(() => {
    const px = Q.screenCoordinate.xy, k = vKeep, b = impBayer(px);
    Q.If(Q.select(k.lessThan(0), b.lessThanEqual(Q.abs(k)), b.greaterThan(k)), () => { Q.Discard(); });
    // 3D eye distance, the same measure the PT pool claims by (fly mode included).
    // CP5: the near hole is a per-TREE threshold (hash of the instance origin), so a
    // whole tree drops out at its own distance instead of a 4x4 Bayer screen door.
    const hole = pu.hole,
      eyeD = T.length(T.cameraPosition.sub(vOrigin as never)) as unknown as N;
    Q.If(vLuck.greaterThan(Q.clamp(eyeD.sub(hole.x).div(Q.max(hole.y.sub(hole.x), f(1e-3))), 0, 1)), () => { Q.Discard(); });
    const o = vCam, rd = Q.normalize(vLocal.sub(o)).toVar(), R = pu.uRadius, gm = pu.uGrid.sub(1);
    // The three views around the eye direction (to the proxy centre: one triangle per tree).
    const gp = Q.clamp(hemiOctEncode(Q.normalize(o)).mul(gm), Q.vec2(0), Q.vec2(gm));
    const base = Q.min(Q.floor(gp), Q.vec2(pu.uGrid.sub(2))), fr = gp.sub(base);
    const lower = fr.x.add(fr.y).lessThan(1);
    const c0 = Q.select(lower, base, base.add(Q.vec2(1, 1))), c1 = base.add(Q.vec2(1, 0)), c2 = base.add(Q.vec2(0, 1));
    const w = Q.select(lower, Q.vec3(f(1).sub(fr.x).sub(fr.y), fr.x, fr.y),
      Q.vec3(fr.x.add(fr.y).sub(1), f(1).sub(fr.y), f(1).sub(fr.x))).toVar();
    // Mip from the pixel footprint on the nearest view (same rule as the march).
    const f0 = hemiOctDecode(c0.div(gm)), r0 = frameRight(f0), u0 = Q.cross(f0, r0);
    const duv = frameUVP(o.add(rd.mul(o.dot(f0).negate().div(Q.min(rd.dot(f0), f(-0.05))))), r0, u0, pu.uExtent)
      .mul(pu.uAtlasPx.div(pu.uGrid));
    const fp = Q.max(Q.dFdx(duv).dot(Q.dFdx(duv)), Q.dFdy(duv).dot(Q.dFdy(duv))).add(1e-8);
    const lod = Q.clamp(Q.log2(fp).mul(0.5).add(impostorLodBias as unknown as N), 0, 7).toVar();
    const accA = f(0).toVar(), accC = Q.vec3(0).toVar(), accN = Q.vec3(0).toVar(), accX = Q.vec2(0).toVar(), accP = Q.vec3(0).toVar(), accL = Q.vec3(0).toVar();
    for (const [cell, wk] of [[c0, w.x], [c1, w.y], [c2, w.z]] as const) {
      const fk = hemiOctDecode(cell.div(gm)), rk = frameRight(fk), uk = Q.cross(fk, rk);
      const den = Q.min(rd.dot(fk), f(-0.05)), of = o.dot(fk);
      const uv0 = frameUVP(o.add(rd.mul(of.negate().div(den))), rk, uk, pu.uExtent);
      const x0 = samp(tX, atlasUVLodP(cell, uv0, lod, pu.uGrid, pu.uAtlasPx), lod);
      // one parallax step: move to the view's baked surface depth (aux.b: dot(p, f) = depth * R)
      const z0 = x0.b.div(Q.max(x0.a, f(0.02)));
      const p1 = o.add(rd.mul(z0.mul(R).sub(of).div(den)));
      const uv1 = frameUVP(p1, rk, uk, pu.uExtent), auv = atlasUVLodP(cell, uv1, lod, pu.uGrid, pu.uAtlasPx);
      const inside = f(1).sub(Q.select(anyOutOfFrame(uv1), f(1), f(0)));
      const a = samp(tA, auv, lod), n = samp(tN, auv, lod), x = samp(tX, auv, lod);
      const wa = wk.mul(inside);
      accA.addAssign(wa.mul(a.a)); accC.addAssign(wa.mul(a.rgb)); accN.addAssign(wa.mul(n.rgb));
      accX.addAssign(wa.mul(x.rg)); accP.addAssign(wa.mul(a.a).mul(p1));
      if (tL) accL.addAssign(wa.mul(samp(tL, auv, lod).rgb));
    }
    // user 12-14 "dots moving": a binary cut aliases every crown edge and leaf hole, and those
    // pixels flip as the camera moves. With MSAA the cut is SHARPENED coverage instead (Golus,
    // "Anti-aliased Alpha Test": (a - cut) / fwidth(a) + 0.5) for alpha-to-coverage - the same
    // fix the grass uses (grassFragTsl.ts GRASS_A2C). Bayer path unchanged without MSAA.
    const cutV = cut(lod);
    // CP12-A: sharp Golus coverage at near mips; at deep mips (small on-screen crowns) the
    // binary cut reshuffles every sub-pixel move, so crossfade to the coverage-preserving
    // soft value that maps cutV to 0.5 (Castano). A2C path only; Bayer path stays f(1).
    const sharp = Q.clamp(accA.sub(cutV).div(Q.max(T.fwidth(accA as never) as unknown as N, f(1e-4))).add(0.5), 0, 1);
    const plain = Q.clamp(accA.div(Q.max(cutV.mul(f(2)), f(1e-3))), 0, 1);
    const soft = Q.smoothstep((impSoftLod as unknown as N).x, (impSoftLod as unknown as N).y, lod);
    const cover = IMP_A2C ? Q.mix(sharp, plain, soft) : f(1);
    Q.If(IMP_A2C ? cover.lessThan(0.02) : accA.lessThanEqual(cutV), () => { Q.Discard(); });
    const inv = f(1).div(Q.max(accA, f(0.02)));
    const same = ptLeaf !== null && canopyOn() && !IMP_OLD_LIGHT;
    const albedo0 = same ? accC.mul(inv).mul(pu.uShade) : accC.mul(inv).mul(pu.uShade).mul(pu.uTint);
    const leaf = Q.clamp(accX.y.mul(inv), 0, 1);
    // user 12-29: the SAME per-tree crown tint as the PT leaf mesh (crownTintTsl), leaf texels only
    const tinted = ptLeaf !== null && canopyOn()
      ? albedo0.mul(Q.mix(Q.vec3(1), crownTintTsl(vYaw as never) as unknown as N, leaf)) : albedo0;
    const albedo = same ? Q.mix(tinted.mul(f(FAR_CROWN_SUN_V1.wood)), meshLeafGrade(tinted, pu.uTint), leaf) : tinted;
    const nL = accN.mul(inv).mul(2).sub(1), depth = Q.clamp(accX.x.mul(inv), 0, 1);
    const c = Q.cos(vYaw), s = Q.sin(vYaw);
    const world = toWorld(accP.mul(inv), c, s, vScale, vOrigin);
    const viewDir = Q.normalize(Q.cameraPosition.sub(world));
    const viewZ = Q.cameraViewMatrix.mul(Q.vec4(world, 1)).z.negate();
    const can = ptLeaf !== null && canopyOn();
    const nBase = rotDir(nL, c, s);
    // CP12-A O2 guard: at deep mips accN averages toward 0, so normalizing a short vector
    // gives random lighting per pixel. Blend a short filtered normal toward the crown dome
    // direction; canopyDome() is the one dome builder (feed it the dome direction itself).
    const nLen = Q.length(nL);
    const domeN = can ? canopyDome(Q.normalize(world.sub(vOrigin)), world, vOrigin, viewZ, leaf) : nBase;
    const nSafe = can
      ? Q.normalize(Q.mix(domeN, nBase, Q.smoothstep(f(0.25), f(0.6), nLen)))
      : nBase;
    const nb = can ? canopyDome(nSafe, world, vOrigin, viewZ, leaf) : nBase;
    // An atlas array's iScale already holds the bake radius (unit proxy), a single pack's does not.
    const crownH = vScale.mul(f(array && !IMP_OLD_LIGHT ? CANOPY_V1.crownHalfM / PT_PACK_RADIUS_M : CANOPY_V1.crownHalfM));
    // user 12-18: a PT tree pack relights with the PT leaf mesh's own maths (impostorPtLight.ts)
    const shadeMul = can ? canopySelfAO(world, vOrigin, crownH, leaf)
      .mul(canopyCrease(world, vOrigin, crownH, leaf)).mul(same ? crownInnerAO(world, vOrigin, crownH, leaf) : f(1)) : null;
    const key = same ? vCloudKey.mul(crownSunVis(world, Q.normalize(nb), vOrigin, crownH, viewZ)) : vCloudKey;
    const lit0 = tL ? accL.mul(inv).mul(2)
      : ptLeaf !== null ? ptShadeSpread(nb as never, albedo as never, viewDir as never, leaf as never,
        ptLeaf, can ? CANOPY_V1.fill : 0, shadeMul as never, key as never, same) as unknown as N
        : L.impShadeSpread(nb, albedo, world, viewDir, depth, leaf) as N;
    // FLY CP4 T1/T2: lower crown self-shade + saturation/gain (trees only; ?canopy=0 = identity).
    const litG = can && !same ? canopyGrade(lit0) : lit0;
    const lit = ptLeaf !== null ? litG.mul(vSlopeRatio as never) as unknown as N : litG;
    const clip = Q.cameraProjectionMatrix.mul(Q.cameraViewMatrix).mul(Q.vec4(world, 1));
    Q.depth.assign(clip.z.div(clip.w));
    // PT.14 CP3 (ground fields only, build-time flag - trees never pay it):
    // root shade at the instance origin - forest floor x cascaded sun shadow.
    const litS = groundShade
      ? lit.mul(Q.mix(f(0.55), f(1), forestShadeMap.term(vOrigin as never) as unknown as N)
          .mul(sunShadowAtTsl(vOrigin as never, T.vec3(0, 1, 0), viewZ as never, TERRAIN_TSL) as unknown as N))
      : lit;
    return Q.vec4(L.vegAtmosphere(litS, world, viewZ), cover);
  })();
}

/** The bag -> node values. PT.10f: the pack values (radius/grid/extent/atlasPx/
 * shade/tint/coverage cut) go into THIS material's own PackU nodes, so writing
 * them per draw (below) can no longer cross-talk between fields. They must be
 * refreshed per draw, not only at build: fieldForestSetup/standFarSetup write
 * the look's uShade/uTint into the bag AFTER the material is created.
 * The LIGHT loop shares sun/fog (global, identical for every field) and the
 * crown rows; every PT pack carries the same neutral crownLook
 * (ptImpostorBake makePack), so no PT field is shaded with another's crown. */
function makeSync(bag: Record<string, THREE.IUniform>, pu: PackU): () => void {
  const writePack = (): void => {
    (impSoftLod as unknown as { value: THREE.Vector2 }).value.set(VEG_AA_V1.impSoftLod[0], VEG_AA_V1.impSoftLod[1]);
    const set = (node: { value: unknown }, name: string): void => {
      const v = bag[name]?.value; if (v !== undefined && v !== null) node.value = bindable(v) as never;
    };
    set(pu.uGrid as never, 'uGrid'); set(pu.uExtent as never, 'uExtent'); set(pu.uAtlasPx as never, 'uAtlasPx');
    set(pu.uRadius as never, 'uRadius'); set(pu.uShade as never, 'uShade'); set(pu.uTint as never, 'uTint');
    const thr = (bag.uCovThr?.value as number[] | undefined) ?? [];
    const t = (i: number): number => thr[Math.min(i, thr.length - 1)] ?? 0.5;
    (pu.uCovA as never as { value: THREE.Vector4 }).value.set(t(0), t(1), t(2), t(3));
    (pu.uCovB as never as { value: THREE.Vector4 }).value.set(t(4), t(5), t(6), t(7));
  };
  writePack();
  const lights = valueNodes(LIGHT as unknown as Record<string, unknown>);
  return () => {
    writePack();
    for (const [name, c] of lights) if (bag[name]?.value !== undefined) c.value = bindable(bag[name]!.value);
  };
}

/** One instanced draw with the 3-view blend. Mirrors impostorInstancedMaterial's bag handling. */
export function impostorBlendMaterial(src: THREE.ShaderMaterial, arrays?: AtlasArrays,
  covTable?: THREE.DataTexture, groundShade = false, ptLeaf: PtLeafLook | null = null): THREE.ShaderMaterial {
  const bag = src.uniforms as Record<string, THREE.IUniform>;
  if (arrays) {
    bag.uAlbedo!.value = arrays.albedo; bag.uNormal!.value = arrays.normal; bag.uAux = { value: arrays.aux };
    bag.uRadius!.value = 1; bag.uExtent!.value = 1.05;
  }
  const albedo = bag.uAlbedo!.value as THREE.Texture, aux = (bag.uAux?.value as THREE.Texture | null) ?? albedo;
  addCrownUniforms(bag); // the stand mesh's crown rows impShadeTree reads
  const mat = new MeshBasicNodeMaterial({ side: src.side, transparent: false, depthWrite: true, depthTest: true });
  mat.name = 'impostor.blend3.tsl';
  (mat as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms = bag;
  const refLit = bag.uLit?.value as THREE.Texture | null | undefined;
  mat.alphaToCoverage = IMP_A2C;
  // same-texture nodes merge into one binding, so a pack without its own aux atlas keeps a private graph
  if (!arrays && !covTable && !refLit && aux !== albedo) {
    const raw = [albedo, bag.uNormal!.value as THREE.Texture, aux] as const;
    const g = sharedGraph(raw, groundShade, ptLeaf);
    const vals: PackVals = { u: packValues(), tex: raw };
    if (ptLeaf) { vals.u.uLeafMeanAo.value = ptLeaf.ao; vals.u.uLeafMeanRough.value = ptLeaf.rough; }
    mat.userData.packVals = vals; mat.userData.nearHole = vals.u.hole;
    mat.positionNode = g.position as never; mat.colorNode = g.colour as never;
    const syncS = makeSync(bag, vals.u as unknown as PackU); syncS();
    (mat.userData as Record<string, unknown>).tslSync = syncS;
    src.dispose();
    return mat as unknown as THREE.ShaderMaterial;
  }
  const tex = [Q.texture(albedo), Q.texture(bag.uNormal!.value), Q.texture(aux)] as const;
  const pu = makePackU();
  mat.positionNode = position(!!arrays, ptLeaf !== null, pu.uRadius) as never;
  mat.userData.nearHole = pu.hole;
  mat.userData.packU = pu;
  const cut = makeCovCut(covTable, pu);
  const relit = colour(...tex, !!arrays, null, cut, pu, groundShade, ptLeaf);
  mat.colorNode = relit as never;
  // DIAGNOSTIC: a ?bakeLit=1 pack carries the mesh's lit atlas; __IMPREF(true) swaps to it at runtime.
  if (refLit) {
    const ref = colour(...tex, !!arrays, Q.texture(refLit), cut, pu, groundShade);
    Object.assign(globalThis, { __IMPREF: (on: boolean): void => { mat.colorNode = (on ? ref : relit) as never; mat.needsUpdate = true; } });
  }
  const sync = makeSync(bag, pu); sync();
  (mat.userData as Record<string, unknown>).tslSync = sync;
  src.dispose();
  return mat as unknown as THREE.ShaderMaterial;
}
