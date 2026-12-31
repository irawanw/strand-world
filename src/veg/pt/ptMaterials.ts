/* ptMaterials.ts - TSL materials for ProcThreeTree geometry (PT.2 slice).
 * Purpose: shared by ALL TreeGen species. Bark: albedo + normal + ORM
 * (roughness/ao from the packed map; NO vertex tint - the wood tint is green-
 * biased, PT.3 teal fix). Leaf: the same maps with alphaTest 0.43, two-sided,
 * an underside brightening for back faces (undersideMix 0.15, their tree.js),
 * vertex tint rescaled to mean 1 (probed mean 0.5; PT.3b world parity), and
 * back-light terms at WORLD parity (PT.3b, replacing TreeGen's leafLight
 * coefficients): the hero material's VEG_LEAF_TRANSMIT 0.35 x max(0,-N.L) plus
 * its forward-scatter lobe 0.3 x pow(max(V.-L),8), added as emissive (shadow
 * visibility is NOT applied to the transmitted term - the hero adds its terms
 * post-lighting too, but shadowed; noted). Wind is their wind.js vertex math
 * in TSL on positionNode: height-
 * weighted sway on both materials, per-leaf flutter from the 'wind' attribute
 * (weight/phase/flex/span) on the leaf. Non-instanced meshes only (the
 * instanceMatrix branch of their shader arrives with PT.3's stand instancing).
 * Inputs: PtWireMaps texel blocks + the recipe height (wind tgHeight).
 * Outputs: { bark, leaf, wind.update(...), setSun(dir, color, intensity) }.
 * Invariants: albedo textures carry SRGBColorSpace; ORM/normal stay linear;
 * bark wraps (uv tiles), leaf clamps (card uvs 0..1); transmission and
 * undersideMix is the TreeGen designer default (0.15) - SKU-level
 * overrides belong in ptRecipe, not here. Their bark PARALLAX trace
 * (bark-shader.js joint/youngSkin blending) is intentionally NOT ported in
 * PT.2 (playbook: "TSL bark (normal/ORM maps)").
 * How to change safely: keep coefficients identical to wind.js / tree.js
 * leafLight; advance wind.update + setSun from the owning page/system. */
import { REAL_V1 } from '../../config/realism';
import { CANOPY_V1, MESH_LEAF_V1, canopyOn } from '../../config/canopy';
import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial, PhysicalLightingModel, type Node } from 'three/webgpu';
import * as T from 'three/tsl';
import type { PtWireMap, PtWireMaps } from './ptBuild';
import { TERRAIN_TSL } from '../../render/tsl/terrainSharedTsl';
import { sunShadowAtTsl } from '../../render/tsl/shadowTsl';
import { forestShadeMap } from '../../render/shadow/forestShadeMap';
import { BWIND_RANGE_M } from './branchWind';
import type { PtBranchWind, PtForbSway } from '../../config/ptWind';
import { cloudShadowAtTsl } from '../../render/tsl/cloudShadowTsl';
import { terrainLightRatioAt } from '../../render/tsl/slopeKeyTsl';
import { instanceMatrixOf, type NodeBuilderLike } from './ptInstanceMatrix';
import { crownTintTsl, yawFromInstanceTsl } from './crownTintTsl';
/** CP3: multiply only the direct sun key on the PT tree mesh by the cloud sheet shade
 *  (the per-instance vertex varying), leaving the hemisphere sky fill untouched. */
class CloudKeyLightingModel extends PhysicalLightingModel {
  private readonly cloudKey: Node<'float'>;
  private readonly slopeRatio: Node<'float'>;
  private readonly sunVis: Node<'float'>;
  constructor(cloudKey: Node<'float'>, slopeRatio: Node<'float'>, sunVis: Node<'float'>) {
    super(); this.cloudKey = cloudKey; this.slopeRatio = slopeRatio; this.sunVis = sunVis;
  }
  override direct(data: Parameters<PhysicalLightingModel['direct']>[0],
    builder: Parameters<PhysicalLightingModel['direct']>[1]): void {
    const lc = data.lightColor as unknown as Node<'vec3'>;
    super.direct({ ...data, lightColor: lc.mul(this.cloudKey).mul(this.sunVis) as never }, builder);
  }
  /** CP7-B2: scale the WHOLE lit colour (direct + indirect + specular) by the terrain
   *  irradiance ratio at the tree base; emissive nodes are scaled separately below. */
  override finish(builder: Parameters<PhysicalLightingModel['finish']>[0]): void {
    super.finish(builder);
    const ctx = (builder as unknown as { context: { outgoingLight: Node<'vec3'> } }).context;
    ctx.outgoingLight.assign(ctx.outgoingLight.mul(this.slopeRatio) as never);
  }
}
export interface PtWindState {
  update(seconds: number, strength?: number,
    opts?: { direction?: number; speed?: number; flutter?: number; flutterHz?: number }): void;
}
export interface PtMaterials {
  bark: MeshStandardNodeMaterial;
  leaf: MeshStandardNodeMaterial;
  /** PT.8i arm b: leaf without normal/ORM fetches (albedo+alphaTest+translucency kept). */
  leafLite: MeshStandardNodeMaterial;
  /** PT.4 shadow twins: same wind displacement, leaf twin alpha-tests at 0.43. */
  barkDepth: MeshBasicNodeMaterial;
  leafDepth: MeshBasicNodeMaterial;
  wind: PtWindState;
  /** debug: the live wind uniforms (fastshot evalJs reads .value) */
  windU: { time: { value: number }; strength: { value: number }; height: { value: number } };
  /** Direction TO the sun + its (color x intensity) for the transmitted term. */
  setSun(dirToSun: THREE.Vector3, color: THREE.Color, intensity: number): void;
  /** Sky/ground ambient colours (shared U.uSkyColor/uGroundColor) for the bark fill. */
  setAmbient(sky: THREE.Color, ground: THREE.Color): void;
}
/** Shared with the PT.8c impostor bake (same texel wrapping/colour rules). */
export function ptMapTexture(m: PtWireMap, srgb: boolean, repeat: boolean): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array(m.data), m.w, m.h);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) { tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping; }
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
/**
 * PT.4 depth twin for the cascade passes. The cascade targets are hardware depth
 * textures (the live twins write vec4(1) with colorWrite off and let the rasterizer
 * store depth), so a basic node material carrying the SAME wind positionNode plus
 * the leaf cutout discard is the whole job - no packed-depth fragment needed.
 */
function makeDepthTwin(windNode: unknown, leafAlbedo: THREE.DataTexture | null): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial(leafAlbedo ? { map: leafAlbedo, alphaTest: 0.43, side: THREE.DoubleSide } : {});
  m.positionNode = windNode as never;
  m.colorWrite = false;
  return m;
}
/**
 * Leaf diffuse + back-light nodes (PT.3b world parity). Diffuse = albedo x vertex
 * tint rescaled to mean 1 (probed mean 0.5 - the halving read near-black in-world),
 * with TreeGen's underside brightening on back faces (undersideMix 0.15 toward
 * white*sqrt(brightness)). Back-light at the hero material's gains: VEG_LEAF_TRANSMIT
 * 0.35 x max(0,-N.L) plus the forward-scatter lobe 0.3 x pow(max(V.-L),8).
 */
function makeLeafLightNodes(leafAlbedo: THREE.DataTexture, sunDir: Node<'vec3'>, sunColor: Node<'vec3'>,
  grade: { satGain: number; gain: number; fill: number; sky: Node<'vec3'>; ground: Node<'vec3'>;
    orm: THREE.DataTexture; ao: Node<'float'>; tint?: Node<'vec3'>;
    leafTint?: readonly [number, number, number] | undefined } | null = null) {
  // FLY CP4 T2: saturation lift around luma + canopy gain on the leaf albedo (mesh side of the
  // same grade the impostor applies to its lit colour; linear luma is preserved by the lift).
  const gr = (rgb: Node<'vec3'>): Node<'vec3'> => {
    if (!grade) return rgb;
    // user 12-29: the per-tree crown tint (crownTintTsl), at the albedo like the impostor's
    if (grade.tint) rgb = rgb.mul(grade.tint) as Node<'vec3'>;
    rgb = rgb.mul(T.vec3(...(grade.leafTint ?? MESH_LEAF_V1.tint))) as Node<'vec3'>;
    const lum = T.dot(rgb, T.vec3(0.2126, 0.7152, 0.0722));
    // MESH_LEAF_V1.lift: mesh-only lift (user 12-28: crowns read far darker than the impostors).
    const sat = T.mix(T.vec3(lum), rgb, T.float(grade.satGain * MESH_LEAF_V1.sat)) as Node<'vec3'>;
    return sat.mul(T.float(grade.gain * MESH_LEAF_V1.lift));
  };
  // PT.15 CP1 fix: the vertex tint is applied ONCE. MeshStandardNodeMaterial has
  // vertexColors: true, and three's setupDiffuseColor does colorNode.mul(vertexColor()),
  // so the old explicit mul(T.vertexColor()) here squared the tint - saturated petal
  // blues went (0.07,0.11,0.61) -> (0.005,0.012,0.37) (near-black red/green) and brown
  // stems crushed to black. The emissive term is NOT touched by the material's
  // vertexColors, so it keeps its own single tint multiply.
  const colorNode = T.Fn(() => {
    const c = T.texture(leafAlbedo, T.uv());
    const rgb = gr(c.rgb.mul(2) as Node<'vec3'>);
    const brightness = T.dot(rgb, T.vec3(0.2126, 0.7152, 0.0722));
    const under = T.mix(rgb, T.vec3(1).mul(T.sqrt(T.max(brightness, 0))), 0.15);
    return T.vec4(T.select(T.frontFacing, rgb, under), c.a);
  })();
  const emissiveNode = T.Fn(() => {
    const diffuse = gr(T.texture(leafAlbedo, T.uv()).rgb.mul(T.vertexColor().rgb).mul(2) as Node<'vec3'>);
    const nl = T.dot(T.normalWorld, sunDir), back = T.max(nl.negate(), 0);
    const viewDir = T.normalize(T.cameraPosition.sub(T.positionWorld)), fwd = T.pow(T.max(T.dot(viewDir, sunDir.negate()), 0), 8);
    const trans = diffuse.mul(sunColor).mul(T.float(0.35).mul(back).add(T.float(0.3).mul(fwd)));
    if (!grade) return trans;
    const raw = trans.mul(grade.ao);
    if (grade.fill <= 0) return raw;
    const ao = T.texture(grade.orm, T.uv()).r;
    const hemi = T.mix(grade.ground, grade.sky, T.normalWorld.y.mul(0.5).add(0.5));
    const est = diffuse.mul(T.max(nl, 0).mul(sunColor).add(hemi.mul(ao))).mul(T.float(1 / Math.PI)).add(trans).mul(grade.ao);
    // user 12-29 "keep shading each tree": the sky floor follows the crown AO too, or every
    // near leaf sat on the same floor (AO 0.05 moved near-crown luma only 84.6 -> 83.2).
    const fl = diffuse.mul(grade.sky).mul(T.float(grade.fill * 1.08)).mul(grade.ao);
    return raw.add(T.max(fl.sub(est), T.vec3(0)));
  })();
  return { colorNode, emissiveNode };
}
/** R-T1 (realism, user refs r1 "the tree also have depth, ours too blatant"): the oak's
 *  sun visibility PER FRAGMENT from the cascades, so outer leaves shade the inner ones,
 *  crowns shade each other and the trunk sits in its crown's shade. Before this the
 *  direct light saw only the cloud sheet: every sun-facing leaf was fully lit and the
 *  crown read as one flat green mass. The bias normal faces the sun (a two-sided card
 *  seen from its back must slide toward the light, not into its own depth); the lookup is
 *  lifted toward the sun by CANOPY_V1.sunShadowLiftM so shell leaves do not shadow themselves. */
function makeSunVis(): Node<'float'> {
  return T.Fn(() => {
    const n = T.normalWorld;
    const nSun = T.select(T.dot(n, TERRAIN_TSL.keyDir).greaterThanEqual(0), n, n.negate());
    const vz = T.cameraViewMatrix.mul(T.vec4(T.positionWorld, 1)).z.negate();
    const p = T.positionWorld.add(TERRAIN_TSL.keyDir.mul(CANOPY_V1.sunShadowLiftM));
    return sunShadowAtTsl(p, nSun, vz, TERRAIN_TSL);
  })() as Node<'float'>;
}
/** PT.14 CP3: root-world varying (instance origin) + its shade factor node. */
function makeRootShade(vRoot: Node<'vec3'>): Node<'float'> {
  return T.Fn(() => {
    const vz = T.cameraPosition.sub(vRoot).length();
    return sunShadowAtTsl(vRoot, T.vec3(0, 1, 0), vz, TERRAIN_TSL).mul(forestShadeMap.term(vRoot));
  })() as Node<'float'>;
}
/** Wind/sun uniforms (their windUniforms() shape, as TSL uniform nodes) + drivers. */
function makeWindUniforms(heightM: number) {
  const uTime = T.uniform(0);
  const uStrength = T.uniform(0);
  const uFlutter = T.uniform(1);
  const uFlutterHz = T.uniform(0);
  const uBreeze = T.uniform(new THREE.Vector2(1, 0));
  const uHeight = T.uniform(heightM);
  const uSunDir = T.uniform(new THREE.Vector3(0, 1, 0));
  const uSunColor = T.uniform(new THREE.Vector3(1, 1, 1));
  const uSky = T.uniform(new THREE.Vector3(0.5, 0.5, 0.5));
  const uGround = T.uniform(new THREE.Vector3(0.2, 0.2, 0.2));
  return {
    uTime, uStrength, uFlutter, uFlutterHz, uBreeze, uHeight, uSunDir, uSunColor, uSky, uGround,
    wind: {
      update(seconds: number, strength = 0.5, opts: { direction?: number; speed?: number; flutter?: number; flutterHz?: number } = {}) {
        const { direction = 0, speed = 1, flutter = 1, flutterHz = 0 } = opts;
        const a = (direction * Math.PI) / 180;
        uTime.value = seconds * speed;
        uStrength.value = strength;
        uBreeze.value.set(Math.cos(a), Math.sin(a));
        uFlutter.value = flutter;
        uFlutterHz.value = flutterHz;
      }
    },
    setSun(dirToSun: THREE.Vector3, color: THREE.Color, intensity: number): void {
      uSunDir.value.copy(dirToSun).normalize();
      uSunColor.value.set(color.r * intensity, color.g * intensity, color.b * intensity);
    },
    setAmbient(sky: THREE.Color, ground: THREE.Color): void {
      uSky.value.set(sky.r, sky.g, sky.b);
      uGround.value.set(ground.r, ground.g, ground.b);
    }
  };
}
/** The wind positionNode (bark: isLeaf false; leaf: true). */
interface CanopyVaryings {
  c: unknown; h: unknown; yaw?: unknown; cy: number; halfMesh: number;
}
function makeWindPosition(wu: ReturnType<typeof makeWindUniforms>, vRoot: ReturnType<typeof T.varying> | null,
  instanced: boolean, bw: PtBranchWind | null, forb: PtForbSway | null,
  canopyV: CanopyVaryings | null = null, vCloudKey: Node<'float'> | null = null,
  vSlopeRatio: Node<'float'> | null = null): (isLeaf: boolean) => unknown {
  // Their wind.js vertex math (sway branch always; flutter branch leaf-only).
  // tgOffset uses the mesh's world translation (their modelMatrix[3].xz).
  // user 12-18: three r186 applies the instance matrix BEFORE positionNode, so for an
  // instanced mesh positionLocal is already in the bucket's (world) frame: p.y was the
  // terrain height, weight clamped to 1 everywhere and the whole plant - the oak's
  // trunk too - slid as one block. The height is now taken from the instance's root.
  const { uTime, uStrength, uFlutter, uFlutterHz, uBreeze, uHeight } = wu;
  return (isLeaf: boolean): unknown => T.Fn(((_in: unknown, builder: NodeBuilderLike) => {
    // user 12-18 "bush and new flower are frozen": T.attribute('instanceMatrix') is NOT a
    // geometry attribute in r186 (three builds its own node), so it compiled to a ZERO
    // matrix: scale 0 multiplied every sway away (only the oak's leaf flutter, which has no
    // scale term, moved) and the root was the world origin. instanceMatrixOf() builds the
    // same node three's instancing uses, for the mesh being compiled.
    const im = instanced ? instanceMatrixOf(builder) : null;
    // PT.14 CP3: root world = instance origin, assigned in the VERTEX stage
    // (a varying only read in the fragment never evaluates its value node there).
    if (vRoot && im) vRoot.assign(im.mul(T.vec4(0, 0, 0, 1)).xyz);
    const p = T.positionLocal.toVar();
    // Instanced plants: the phase comes from EACH plant's own origin, like our forb
    // stems' per-plant phase - the mesh matrix alone is one value for the whole field.
    const root = im ? im.mul(T.vec4(0, 0, 0, 1)).xyz : T.vec3(0);
    const sc = im ? im.mul(T.vec4(0, 1, 0, 0)).xyz.length() : T.float(1);
    const origin = im
      ? T.modelWorldMatrix.mul(T.vec4(root, 1)).xyz
      : T.modelWorldMatrix.mul(T.vec4(0, 0, 0, 1)).xyz;
    if (vCloudKey) vCloudKey.assign(T.float(1).sub(cloudShadowAtTsl(T.vec2(origin.x, origin.z), true, origin.y)));
    if (vSlopeRatio) vSlopeRatio.assign(terrainLightRatioAt(T.vec2(origin.x, origin.z), T.cameraPosition));
    if (canopyV) {
      // FLY CP4 T1: world crown centre + world crown half-height for the leaf dome/self-shade.
      const local = T.vec4(0, canopyV.cy, 0, 1);
      const cLocal = im ? im.mul(local).xyz : local.xyz;
      const cw = T.modelWorldMatrix.mul(T.vec4(cLocal, 1)).xyz;
      const mscale = T.modelWorldMatrix.mul(T.vec4(0, 1, 0, 0)).xyz.length();
      const wsc = (im ? sc : T.float(1)).mul(mscale);
      (canopyV.c as { assign(v: unknown): void }).assign(cw);
      (canopyV.h as { assign(v: unknown): void }).assign(wsc.mul(canopyV.halfMesh));
      if (im && canopyV.yaw) (canopyV.yaw as { assign(v: unknown): void }).assign(yawFromInstanceTsl(im.mul(T.vec4(1, 0, 0, 0)).xyz));
    }
    const off = T.dot(origin.xz, T.vec2(0.21, 0.33));
    const gust = T.sin(uTime.mul(1.72).add(off).add(T.dot(p.xz, T.vec2(0.35, 0.22))));
    const yLocal = im ? p.y.sub(root.y).div(T.max(sc, 0.001)) : p.y;
    const weight = T.clamp(yLocal.div(T.max(uHeight, 0.001)), 0, 1);
    const trunkK = bw ? bw.trunk : forb ? 0 : 1;
    const sway = uStrength.mul(weight.mul(weight)).mul(T.min(uHeight.mul(0.55), 1)).mul(sc).mul(trunkK);
    let out = trunkK > 0
      ? p.add(T.vec3(uBreeze.x, 0, uBreeze.y)
        .mul(sway.mul(T.float(0.084).add(gust.mul(0.112)).add(T.sin(uTime.mul(2.45).add(yLocal).add(off)).mul(0.047)))))
      : p;
    if (bw) out = out.add(branchSway(bw, sc, off, gust, uTime, uStrength, uBreeze, im));
    if (forb) out = forbBend(forb, out, yLocal, weight, sc, off, gust, wu);
    if (isLeaf) {
      const w4 = T.attribute('wind', 'vec4');
      const phase = w4.y.mul(6.283185).add(off);
      const rate = T.select(uFlutterHz.greaterThan(0), uFlutterHz.mul(6.283185),
        T.float(8).add(w4.z.mul(7)));
      const t = uTime.mul(rate).add(phase);
      const tip = w4.x.mul(w4.x).mul(w4.w).mul(uStrength).mul(uFlutter)
        .mul(T.float(0.055).add(w4.z.mul(0.13)));
      const wave = T.sin(t).add(T.sin(t.mul(1.71).add(phase)).mul(0.34));
      const flutterVec = T.normalLocal.mul(wave)
        .add(T.vec3(uBreeze.x, 0.35, uBreeze.y).mul(T.cos(t)).mul(0.48));
      out = out.add(flutterVec.mul(tip.mul(T.float(0.78).add(gust.mul(0.27)))));
    }
    return out;
  }) as never)();
}
/** FLY CP4 T1: lower-crown self-shade factor for the leaf dome and self-shade. */
function makeCanopyAO(vC: Node<'vec3'>, vH: Node<'float'>): Node<'float'> {
  return T.Fn(() => {
    const hRel = T.clamp(T.positionWorld.y.sub(vC.y).div(T.max(vH, T.float(1e-3))), -1, 1);
    const rIn = T.positionWorld.sub(vC).length().div(T.max(vH, T.float(1e-3)));
    const inner = T.mix(T.float(CANOPY_V1.innerAO), T.float(1),
      T.smoothstep(T.float(CANOPY_V1.innerAOR[0]), T.float(CANOPY_V1.innerAOR[1]), rIn));
    return T.mix(T.float(CANOPY_V1.lowAO), T.float(1), hRel.mul(0.5).add(0.5)).mul(inner);
  })();
}
/** FLY CP4 T1: mesh leaf dome normal - blend the base normal toward the crown-centre direction
 *  (the full leaf keeps its normal map as base; leaf-lite has none), same law as the impostor. */
function setCanopyNormals(leaf: MeshStandardNodeMaterial, leafLite: MeshStandardNodeMaterial,
  leafNormal: THREE.Texture, vC: Node<'vec3'>): void {
  const canopyNormal = (mapped: boolean): unknown => T.Fn(() => {
    const TN = T as unknown as { normalMap(t: unknown, s: unknown): Node<'vec3'>;
      negateOnBackSide(n: unknown): Node<'vec3'>; normalViewGeometry: Node<'vec3'> };
    const base = mapped ? TN.normalMap(T.texture(leafNormal, T.uv()), T.vec2(1, 1))
      : TN.negateOnBackSide(TN.normalViewGeometry);
    const pos = T.positionWorld, domeW = T.normalize(pos.sub(vC));
    const domeV = T.normalize(T.cameraViewMatrix.mul(T.vec4(domeW, 0)).xyz);
    const viewZ = T.cameraViewMatrix.mul(T.vec4(pos, 1)).z.negate();
    const k = T.mix(T.float(CANOPY_V1.domeK), T.float(CANOPY_V1.domeKFar),
      T.smoothstep(T.float(CANOPY_V1.domeKFarM[0]), T.float(CANOPY_V1.domeKFarM[1]), viewZ));
    return T.normalize(T.mix(T.normalize(base), domeV, k));
  })();
  leaf.normalNode = canopyNormal(true) as never;
  leafLite.normalNode = canopyNormal(false) as never;
}
/** Plain lit pair: opaque bark + alpha-tested double-sided leaf cards.
 *  PT.14 CP3 opts.groundShade (ground plants only, never the oak stand): the
 *  whole plant takes its ROOT's shade - one cascaded sun-shadow lookup x the
 *  baked forest shade at the instance origin, multiplied into the colour
 *  (per instance, not per leaf pixel: cheap and acne-free). */
/** PT.16 23:55: near flower petals use the shared leaf ORM whose gloss reads
 *  plastic on oxeye's white rays and golden disc; species opt into a roughness
 *  floor so the petal stays matte (leaves follow the same material). */
export const leafRoughFloorFor = (species: string): number | undefined =>
  species === 'oxeye' ? 0.92 : undefined;
export function ptMaterials(maps: PtWireMaps, heightM: number,
  opts?: { groundShade?: boolean; leafRoughFloor?: number | undefined;
    /** the meshes are InstancedMesh (world-placed instances) */
    instanced?: boolean;
    /** per-branch wind (the geometry carries 'bwind'); null/absent = TreeGen's height bend */
    branch?: PtBranchWind | null;
    /** no 'bwind' (flowers, ferns): bend the whole plant like our forb stems instead of
     *  TreeGen's height bend; wind.update strength = perMps x mean wind m/s */
    forb?: PtForbSway | null;
    /** FLY CP4: crown dome light + lower-crown self-shade on the leaves (PT tree only) */
    canopy?: boolean;
    /** near-leaf colour that lands the crown on its own far picture (absent = MESH_LEAF_V1.tint, the oak's) */
    leafTint?: readonly [number, number, number] | undefined }): PtMaterials {
  const barkAlbedo = ptMapTexture(maps.bark.albedo, true, true);
  const barkNormal = ptMapTexture(maps.bark.normal, false, true);
  const barkOrm = ptMapTexture(maps.bark.orm, false, true);
  // PT.16: the oxeye's daisy ray/disc panels are painted in the PT worker
  // (flowerPanels.ts), so near tiers and impostor bake read the same atlas.
  const leafAlbedo = ptMapTexture(maps.leaf.albedo, true, false);
  const leafNormal = ptMapTexture(maps.leaf.normal, false, false);
  const leafOrm = ptMapTexture(maps.leaf.orm, false, false);
  const vRoot = opts?.groundShade ? T.varying(T.vec3(0), 'vRoot') : null;
  const rootShade: Node<'float'> | null = vRoot ? makeRootShade(vRoot) : null;
  // FLY CP4 T1: crown centre + world half-height varyings for the leaf dome and self-shade.
  const cloudMat = opts?.canopy === true;
  const vCloudKey = cloudMat ? T.varying(T.float(1), 'canopyCloudKey') as unknown as Node<'float'> : null;
  const vSlopeRatio = cloudMat ? T.varying(T.float(1), 'ptSlopeRatio') as unknown as Node<'float'> : null;
  const canopyMat = opts?.canopy === true && canopyOn();
  const vCrownC = canopyMat ? T.varying(T.vec3(0), 'canopyCrownC') : null;
  const vCrownH = canopyMat ? T.varying(T.float(1), 'canopyCrownH') : null;
  const vTreeYaw = canopyMat ? T.varying(T.float(0), 'canopyTreeYaw') : null;
  const canopyV = canopyMat && vCrownC && vCrownH
    ? { c: vCrownC, h: vCrownH, yaw: vTreeYaw, cy: CANOPY_V1.crownCyM / 12 * heightM, halfMesh: CANOPY_V1.crownHalfM / 25 * heightM }
    : null;
  const wu = makeWindUniforms(heightM);
  const { uSunDir, uSunColor, uSky, uGround } = wu;
  const windPosition = makeWindPosition(wu, vRoot, vRoot !== null || opts?.instanced === true, opts?.branch ?? null,
    opts?.forb ?? null, canopyV, vCloudKey, vSlopeRatio);
  // No vertexColors on bark (PT.2 review): the wood 'color' attribute is a
  // green-biased tint (mean 0.6/0.7/0.6, probed) whose multiply reads as teal
  // patches on the trunk; their editor's bark shader replaces map_fragment and
  // never lands the same multiply. Leaf tint is neutral grey (mean 0.5) - kept.
  // PT.4: aoMapIntensity 0.55 (hero spends AO at mix(1,ao,0.35) on the key; the
  // packed ORM occlusion crushed backlit trunks to near-black) + an ambient-fill
  // emissive term at the hero's hemisphere level (sky/ground mix x 0.4) so the
  // shadow side keeps the sky fill the hero bark gets from hemiLambertAO.
  const bark = new MeshStandardNodeMaterial({
    map: barkAlbedo, normalMap: barkNormal, roughnessMap: barkOrm, aoMap: barkOrm, aoMapIntensity: 0.55,
    roughness: 1, metalness: 0
  });
  const barkFill = T.Fn(() => T.texture(barkAlbedo, T.uv()).rgb
    .mul(T.mix(uGround, uSky, T.float(0.5).add(T.normalWorld.y.mul(0.5)))).mul(0.4))() as Node<'vec3'>;
  bark.emissiveNode = (vSlopeRatio ? barkFill.mul(vSlopeRatio) : barkFill) as never;
  // PT.14 CP3: bark diffuse takes the root shade (emissive fill stays unshaded,
  // the sky-fill the hero bark gets - shade cools toward sky, never black).
  if (rootShade) {
    bark.colorNode = T.Fn(() => T.texture(barkAlbedo, T.uv()).rgb.mul(rootShade))() as never;
  }
  // ?gshDbg=4: shade probe (grey = rootShade) on bark+leaf diffuse.
  const shadeDbg = opts?.groundShade && typeof location !== 'undefined' && new URLSearchParams(location.search).get('gshDbg') === '4';
  if (shadeDbg && rootShade) {
    bark.colorNode = T.Fn(() => T.vec4(T.vec3(rootShade), 1))() as never;
  }
  bark.positionNode = windPosition(false) as never;
  const leafParams = {
    map: leafAlbedo, normalMap: leafNormal, roughnessMap: leafOrm, aoMap: leafOrm,
    roughness: 1, metalness: 0, vertexColors: true,
    alphaTest: 0.43, side: THREE.DoubleSide
  };
  // PT.16 00:05: species with a matte flower (oxeye) take a physical material with
  // specularIntensity 0 - a roughness floor still left a plastic sheen on white
  // rays and the gold dome; spec 0 is the near-head shader's "no specular" rule.
  const leaf = opts?.leafRoughFloor !== undefined
    ? new MeshPhysicalNodeMaterial({ ...leafParams, specularIntensity: 0 })
    : new MeshStandardNodeMaterial(leafParams);
  const canopyAO = canopyMat ? makeCanopyAO(vCrownC as Node<'vec3'>, vCrownH as Node<'float'>) : null;
  const sunVis = cloudMat ? makeSunVis() : null;
  const sunKey = vCloudKey && sunVis ? uSunColor.mul(vCloudKey).mul(sunVis) : uSunColor;
  const leafNodes = makeLeafLightNodes(leafAlbedo, uSunDir, sunKey,
    canopyMat ? { satGain: CANOPY_V1.satGain, gain: CANOPY_V1.gain, fill: CANOPY_V1.fill, sky: uSky,
      ground: uGround, orm: leafOrm, ao: canopyAO as Node<'float'>, leafTint: opts?.leafTint,
      tint: crownTintTsl(vTreeYaw as unknown as Node<'float'>) } : null);
  const leafBase: unknown = rootShade ? T.Fn(() => {
    const c = leafNodes.colorNode as Node<'vec4'>;
    return T.vec4(c.rgb.mul(rootShade), c.a);
  })() : leafNodes.colorNode;
  const leafColor: unknown = !canopyAO ? leafBase : T.Fn(() => {
    const c = leafBase as Node<'vec4'>;
    return T.vec4(c.rgb.mul(canopyAO), c.a);
  })();
  const leafEmissive: unknown = vSlopeRatio ? (leafNodes.emissiveNode as Node<'vec3'>).mul(vSlopeRatio) : leafNodes.emissiveNode;
  leaf.colorNode = leafColor as never;
  if (shadeDbg && rootShade) {
    leaf.colorNode = T.Fn(() => T.vec4(T.vec3(rootShade), 1))() as never;
  }
  leaf.roughnessNode = opts?.leafRoughFloor !== undefined
    ? T.clamp(T.materialRoughness, T.float(opts.leafRoughFloor), 1) as never
    : null;
  leaf.emissiveNode = leafEmissive as never;
  leaf.positionNode = windPosition(true) as never;
  // PT.8i arm b (leaf-lite): same colour/emissive/wind nodes, no normal map.
  const leafLite = makeLeafLite(leafAlbedo, leafOrm, leafColor, leafEmissive, leaf.positionNode);
  if (canopyV) setCanopyNormals(leaf, leafLite, leafNormal, vCrownC as Node<'vec3'>);
  if (vCloudKey && vSlopeRatio) {
    const vis = sunVis ?? T.float(1);
    const cloudModel = (): PhysicalLightingModel => new CloudKeyLightingModel(vCloudKey, vSlopeRatio, vis);
    bark.setupLightingModel = cloudModel; leaf.setupLightingModel = cloudModel; leafLite.setupLightingModel = cloudModel;
  }
  // user 12-14 "dots moving": with MSAA the leaf alpha test becomes alpha-to-coverage (three's
  // NodeMaterial turns alphaTest into smoothstep(test, test + fwidth(a), a) then) - leaf
  // edges resolve over the 4 samples instead of flipping whole pixels. ?ptA2C=0 = old cut.
  const a2c = REAL_V1.post.msaaSamples > 0 && (typeof location === 'undefined' || new URLSearchParams(location.search).get('ptA2C') !== '0');
  leaf.alphaToCoverage = a2c; leafLite.alphaToCoverage = a2c;
  // PT.4 shadow twins (makeDepthTwin helper below): identical wind displacement
  // so the cast shadow sways with the crown; leaf twin alpha-tests at 0.43.
  const barkDepth = makeDepthTwin(windPosition(false), null);
  const leafDepth = makeDepthTwin(windPosition(true), leafAlbedo);
  return { bark, leaf, leafLite, barkDepth, leafDepth, wind: wu.wind, setSun: wu.setSun, setAmbient: wu.setAmbient,
    windU: { time: wu.uTime, strength: wu.uStrength, height: wu.uHeight } };
}
/** user 12-18 per-branch sway (veg/pt/branchWind.ts arms, config/ptWind.ts response):
 *  each limb and each twig cluster swings on its own phase/rate/direction - the forb
 *  stem rule 0.7 + 0.5 sin. The trunk's arms are 0, so it stands still. sc = instance
 *  scale, off = per-plant phase, gust = the shared gust wave. Returns the offset. */
function branchSway(bw: PtBranchWind, sc: Node<'float'>, off: Node<'float'>, gust: Node<'float'>,
  uTime: Node<'float'>, uStrength: Node<'float'>, uBreeze: Node<'vec2'>, im: Node<'mat4'> | null): Node<'vec3'> {
  const a = T.attribute('bwind', 'vec4');
  // user 12-18 "contract expand not sway": swing ACROSS the branch (TreeGen skin-motion
  // bend = cross(axis, wind), a rotation about the branch base; to first order the tip
  // moves along wind minus its along-axis part). Axes are plant-local: the instance
  // matrix turns them into the (world) frame positionLocal is already in.
  const ax = T.attribute('baxis', 'vec4');
  const axisW = (uv: Node<'vec2'>): Node<'vec3'> => {
    const n = octDecode(uv);
    return im ? T.normalize(im.mul(T.vec4(n, 0)).xyz) : n;
  };
  const across = (d: Node<'vec3'>, axis: Node<'vec3'>): Node<'vec3'> => d.sub(axis.mul(T.dot(d, axis)));
  const axA = axisW(ax.xy), axB = axisW(ax.zw);
  const armA = a.x.mul(BWIND_RANGE_M).mul(sc), armB = a.z.mul(BWIND_RANGE_M).mul(sc);
  const phA = a.y.mul(6.283185), phB = a.w.mul(6.283185);
  const jit = (ph: Node<'float'>, k: number): Node<'float'> => T.fract(ph.mul(k)).sub(0.5);
  const dirAt = (ph: Node<'float'>): Node<'vec3'> => {
    const r = jit(ph, 3.7).mul(bw.dirJitRad);
    const c = T.cos(r), s = T.sin(r);
    return T.vec3(uBreeze.x.mul(c).sub(uBreeze.y.mul(s)), 0, uBreeze.x.mul(s).add(uBreeze.y.mul(c)));
  };
  const rateA = T.float(bw.limbRate).mul(T.float(1).add(jit(phA, 5.3).mul(bw.rateJit)));
  const rateB = T.float(bw.twigRate).mul(T.float(1).add(jit(phB, 5.3).mul(bw.rateJit)));
  const ampA = T.float(1).add(jit(phA, 7.9).mul(bw.ampJit));
  const ampB = T.float(1).add(jit(phB, 7.9).mul(bw.ampJit));
  const gustK = T.float(0.8).add(gust.mul(0.2));
  const oscA = T.float(0.7).add(T.sin(uTime.mul(rateA).add(phA).add(off)).mul(0.5));
  const oscB = T.float(0.7).add(T.sin(uTime.mul(rateB).add(phB).add(off.mul(1.3))).mul(0.5));
  const wob = T.sin(uTime.mul(rateB.mul(0.83)).add(phB.mul(1.7))).mul(bw.cross);
  const crossDir = T.vec3(uBreeze.y.negate(), 0, uBreeze.x);
  const dA = across(dirAt(phA), axA).mul(armA.mul(bw.limbK).mul(uStrength).mul(ampA).mul(oscA).mul(gustK));
  const dB = across(dirAt(phB).mul(oscB).add(crossDir.mul(wob)), axB)
    .mul(armB.mul(bw.twigK).mul(uStrength).mul(ampB).mul(gustK));
  return dA.add(dB);
}

/** Octahedral (u, v) in 0..1 -> unit vector (branchWind.ts octEncode). */
function octDecode(uv: Node<'vec2'>): Node<'vec3'> {
  const f = uv.mul(2).sub(1);
  const z = T.float(1).sub(T.abs(f.x)).sub(T.abs(f.y));
  const t = T.max(z.negate(), 0);
  const x = f.x.add(T.select(f.x.greaterThanEqual(0), t.negate(), t));
  const y = f.y.add(T.select(f.y.greaterThanEqual(0), t.negate(), t));
  return T.normalize(T.vec3(x, y, z));
}

/** user 12-18 "SHOULD MOVE LIKE OUR ORIGINAL FLOWER": the forb stem rule
 *  (shaders/forb/headFrame.glsl makeFrame/makeStem) on a whole TreeGen plant -
 *  tip offset = uStrength (= perMps x mean m/s) x (1 + gustK x gust) x amp x
 *  (0.7 + 0.5 sin(t x rate + phase)) x stem height / 2, growing as weight^2 up the plant,
 *  the bend direction rotated per plant; the point drops by d^2 / 2y so stems bend
 *  instead of stretching. Per-plant phase/amp/rate/direction hash off the origin. */
function forbBend(f: PtForbSway, p: Node<'vec3'>, yLocal: Node<'float'>, weight: Node<'float'>,
  sc: Node<'float'>, off: Node<'float'>, gust: Node<'float'>, wu: ReturnType<typeof makeWindUniforms>): Node<'vec3'> {
  const { uTime, uStrength, uBreeze, uHeight } = wu;
  const h = (k: number): Node<'float'> => T.fract(T.sin(off.mul(k).add(k * 0.37)).mul(43758.5453));
  const phase = h(12.9898).mul(6.283185);
  const amp = T.float(1).add(h(78.233).sub(0.5).mul(f.ampJit));
  const rate = T.float(f.rateRadPerS).mul(T.float(1).add(h(39.425).sub(0.5).mul(f.rateJit)));
  const r = h(51.17).sub(0.5).mul(f.dirJitRad);
  const c = T.cos(r), s = T.sin(r);
  const dir = T.vec3(uBreeze.x.mul(c).sub(uBreeze.y.mul(s)), 0, uBreeze.x.mul(s).add(uBreeze.y.mul(c)));
  const sway = uStrength.mul(T.float(1).add(gust.mul(f.gustK))).mul(amp)
    .mul(T.float(0.7).add(T.sin(uTime.mul(rate).add(phase)).mul(0.5)));
  const d = dir.mul(sway.mul(uHeight.mul(sc).mul(0.5)).mul(weight.mul(weight)));
  const y = T.max(yLocal.mul(sc), 0.02);
  const drop = T.min(T.dot(d, d).div(y.mul(2)), y.mul(0.5));
  return p.add(d).sub(T.vec3(0, drop, 0));
}

/** PT.8i arm b leaf-lite: the leaf's colour/emissive/wind nodes on a standard material
 *  without the normal-map fetch. user 12-17 "LOD tree slightly different shading": the
 *  ORM stays (aoMap darkens the hemi fill, roughness sets the gloss; one fetch serves
 *  both) - without it L1/L2 crowns read lighter than L0. ?ptLiteOrm=0 = the old lite. */
function makeLeafLite(albedo: THREE.Texture, orm: THREE.Texture, color: unknown, emissive: unknown,
  position: unknown): MeshStandardNodeMaterial {
  const liteOrm = typeof location === 'undefined'
    || new URLSearchParams(location.search).get('ptLiteOrm') !== '0';
  const m = new MeshStandardNodeMaterial({
    map: albedo, roughness: 1, metalness: 0, vertexColors: true,
    ...(liteOrm ? { roughnessMap: orm, aoMap: orm } : {}),
    alphaTest: 0.43, side: THREE.DoubleSide
  });
  m.colorNode = color as never;
  m.emissiveNode = emissive as never;
  m.positionNode = position as never;
  return m;
}
