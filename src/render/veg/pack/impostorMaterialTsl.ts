/* impostorMaterialTsl.ts - R6: hand-written WebGPU impostor material.
 * Purpose: the depth-marched pack impostor's maths lives here as three TSL nodes, NOT as a
 * generated GLSL stage pair. WebGL keeps the original GLSL3 program byte-for-byte.
 * Inputs: the GLSL material's uniform bag (same objects) from createImpostor.
 * Outputs: a MeshBasicNodeMaterial with the same bag + a per-draw sync hook.
 * Invariants: three projects the box (positionNode); varyings are shared nodes; no early
 * return from the fragment Fn (If/Break); WebGPU depth is cameraProjectionMatrix *
 * cameraViewMatrix * modelWorldMatrix * hitLocal with clip.z/clip.w in 0..1 (no GL *0.5+0.5).
 * Lighting helpers come from the repo's GLSL->TSL generator as approved in the design note.
 * How to change safely: re-shoot the WebGL|WebGPU C4 impostor crop after any edit. */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import * as T from 'three/tsl';
import {
  uGrid, uExtent, uAtlasPx, octDecode, hemiOctEncode, hemiOctDecode, frameRight,
  impHash, frameUV, atlasUVLod, impBayer, pickFrame, cutoutColour, anyOutOfFrame
} from './impostorTslMath';
import { bindable } from '../../shared/tslUniformValue';
export { bindTslSync } from '../../shared/nodeMaterialTsl';
import * as LIGHT from '../../shared/impostorLightTsl';
import { OAK_LAB_V1 } from '../../../config/oakLab';
import type { AtlasArrays } from './atlasArray';
import { HERO_V1 } from '../../../config/hero';
/** Query cache for the two crown-fill A/B knobs (no probe switches shipped). */
const DBG_Q = typeof location === 'undefined' ? null : new URLSearchParams(pageSearch());
/** Coarser-mip crown fill for the march (?impFill=n A/B); 0 = the old fine-mip march. */
const IMP_FILL = (() => { const v = DBG_Q?.get('impFill'); return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : 2; })();
/** Sun pass atlas mip: fine enough to keep the leaf gaps (mip 2 filled the crown solid). */
const SUN_MIP = 1;
/** Threshold drop per mip level (?impCovLod=k A/B); 0 = the old fixed threshold. */
const IMP_COV_LOD = (() => { const v = typeof location === 'undefined' ? null : new URLSearchParams(pageSearch()).get('impCovLod');
  return v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : 0.5; })();

/** Minimal structural view of a TSL node (the upstream .d.ts is stricter than the runtime). */
interface N {
  assign(v: unknown): void; mulAssign(v: unknown): void; divAssign(v: unknown): void;
  toVar(name?: string): N; mul(v: unknown): N; div(v: unknown): N; add(v: unknown): N; sub(v: unknown): N;
  neg(): N; negate(): N; x: N; y: N; z: N; w: N; r: N; g: N; b: N; a: N; xyz: N; xz: N; rg: N; rgb: N;
  greaterThan(v: unknown): N; lessThan(v: unknown): N; lessThanEqual(v: unknown): N;
  greaterThanEqual(v: unknown): N; equal(v: unknown): N; not(): N; and(v: unknown): N;
  or(v: unknown): N; sample(uv: unknown): N; level(l: unknown): N; depth(l: unknown): N;
}
const nn = (v: unknown): N => v as N;
type QName = 'float' | 'vec2' | 'vec3' | 'vec4' | 'bool' | 'int' | 'normalize' | 'clamp'
  | 'cos' | 'sin' | 'attribute' | 'max' | 'min' | 'abs' | 'ceil' | 'log2' | 'dot' | 'dFdx' | 'dFdy' | 'cross' | 'floor'
  | 'mod' | 'fract' | 'sin' | 'exp2' | 'lessThan' | 'greaterThan' | 'any' | 'select'
  | 'array' | 'texture' | 'uniform' | 'varying' | 'Fn' | 'If' | 'Loop' | 'Break'
  | 'Continue' | 'Discard';
type QF = Record<QName, (...args: unknown[]) => N>;
const Q = T as unknown as QF;
const FN = T.Fn as unknown as (cb: (args: N[]) => N, opts?: unknown) => () => N;
const IF = T.If as unknown as (c: N, cb: () => void) => { ['Else']: (cb: () => void) => void };
const LOOP = T.Loop as unknown as (o: unknown, cb: (s: { i: N }) => void) => void;
const uniforms = {
  uCamLocal: T.uniform('vec3'), uMeshMat: T.uniform('mat4'), uRadius: T.uniform('float'),
  uDissolve: T.uniform('float'), uCoverage: T.uniform('float'), uShade: T.uniform('float'),
  uLodBias: T.uniform('float'), uDithMode: T.uniform('float'), uTint: T.uniform('vec3')
};
// Sampler nodes are built from the REAL pack textures at construction (no 1x1 placeholder).
let uAlbedo: N, uNormal: N;
/* The stand-material bake's aux atlas (r = crown depth, g = leaf flag). When the pack has
 * it, the hit is lit by LIGHT.impShadeTree = the stand mesh's own shadeTree leaf path
 * (shaders/impostorLight.glsl). ?impAux=0 keeps the previous lighting for A/B. */
let uAux: N, hasAux = false;
/** The stand mesh's crown uniforms, from the SAME config rows heroSystem.createHeroMaterials
 *  writes for the stand (crown = OAK_LAB_V1, sotmOakSystem.setupMaterials). */
export function addCrownUniforms(bag: Record<string, THREE.IUniform>): void {
  const c = OAK_LAB_V1;
  bag.uLeafAo ??= { value: new THREE.Vector2(c.leafAo[0], c.leafAo[1]) };
  bag.uLabCrown ??= { value: new THREE.Vector4(c.crown[0], c.crown[1], c.crown[2], c.crown[3]) };
  bag.uHero ??= { value: new THREE.Vector4(HERO_V1.bark.tile, HERO_V1.leaf.hueJitter, c.thickness, HERO_V1.bark.normalGain) };
  bag.uHeroTint ??= { value: new THREE.Color(HERO_V1.leaf.tint[0], HERO_V1.leaf.tint[1], HERO_V1.leaf.tint[2]) };
}
function setAux(bag: Record<string, THREE.IUniform>, fallback: THREE.Texture): void {
  const aux = bag.uAux?.value as THREE.Texture | null | undefined;
  hasAux = !!aux && DBG_Q?.get('impAux') !== '0';
  uAux = Q.texture(aux ?? fallback);
  if (hasAux) addCrownUniforms(bag);
}
const vLocal = T.varying(T.vec3(), 'vLocal') as unknown as N;
const vCamLocal = T.varying(T.vec3(), 'vCamLocal') as unknown as N;
const vOrigin = T.varying(T.vec3(), 'vOrigin') as unknown as N;
const vYaw = T.varying(T.float(), 'vYaw') as unknown as N;
const vScale = T.varying(T.float(), 'vScale') as unknown as N;
/** HAB H1: signed per-instance keep; the mesh's bayer hand-off owns the same pixels. */
const vImpKeep = T.varying(T.float(), 'vImpKeep') as unknown as N;
/** K2: the instance's atlas layer when the atlases are texture ARRAYS (one draw, all variants). */
const vLayer = T.varying(T.float(), 'vLayer') as unknown as N;
/** One atlas fetch; `array` (fixed per material at construction - TSL Fns build lazily, so a
 *  module flag read inside them would see whichever material was made last). */
/** K2: the layer index is ROUNDED. three builds `.depth()` as i32(), which truncates, and the
 *  interpolated varying can land at 1.99999 for layer 2: those pixels sampled ANOTHER variant's
 *  atlas, a pattern that reshuffled with every tiny camera turn (the crowns mixed up). */
const sampler = (array: boolean) => (tex: N, uv: unknown, lod: unknown): N =>
  (array ? tex.sample(uv).depth(nn(Q.floor(vLayer.add(f(0.5))))) : tex.sample(uv)).level(lod);
const H = {
  grid: nn(uGrid), extent: nn(uExtent), atlasPx: nn(uAtlasPx),
  octDecode: octDecode as unknown as (o: N) => N,
  hemiOctEncode: hemiOctEncode as unknown as (d: N) => N,
  hemiOctDecode: hemiOctDecode as unknown as (uv: N) => N,
  frameRight: frameRight as unknown as (f: N) => N,
  impHash: impHash as unknown as (p: N) => N,
  frameUV: frameUV as unknown as (p: N, r: N, u: N) => N,
  atlasUVLod: atlasUVLod as unknown as (c: N, uv: N, lod: N) => N,
  impBayer: impBayer as unknown as (p: N) => N,
  pickFrame: pickFrame as unknown as (g: N, xi: N) => N,
  cutoutColour: cutoutColour as unknown as (rgb: N, a: N) => N,
  anyOutOfFrame: anyOutOfFrame as unknown as (uv: N) => N
};
const f = (v: number): N => nn(Q.float(v));
const v2 = (x: number, y: number): N => nn(Q.vec2(x, y));
const v3 = (x: number, y: number, z: number): N => nn(Q.vec3(x, y, z));
const v4 = (p: N, w: number): N => nn(Q.vec4(p, w));
const dotv = (a: N, b: N): N => nn(Q.dot(a, b));
const max2 = (a: N, b: N): N => nn(Q.max(a, b));

/** One bag -> every node this material (and the imported lighting helpers) reads. */
function makeSync(bag: Record<string, THREE.IUniform>, albedo: N, normal: N): () => void {
  return () => {
    const nodes: Record<string, { value?: unknown }> = { ...uniforms,
      uGrid: nn(uGrid), uExtent: nn(uExtent), uAtlasPx: nn(uAtlasPx),
      uAlbedo: albedo, uNormal: normal, uAux: uAux } as unknown as Record<string, { value?: unknown }>;
    for (const [name, node] of Object.entries(LIGHT)) {
      const c = node as { value?: unknown };
      if (typeof c !== 'object') continue;
      if ('value' in c) nodes[name] = c;
    }
    for (const [name, node] of Object.entries(nodes)) {
      const src = bag[name];
      if (!src || !node) continue; // uAux exists only once an old material ran setAux
      if (src.value !== undefined) node.value = bindable(src.value);
    }
  };
}

/** Node builders (no toVar: the caller puts the vars on the active Fn stack). */
function basisNodes(fr: N): [N, N] {
  const r = nn(H.frameRight(fr));
  return [r, nn(Q.cross(fr, r))];
}
function rayNodes(o: N, rd: N): [N, N] {
  const inv = v3(1, 1, 1).div(rd), e = H.extent;
  const aa = e.negate().sub(o).mul(inv), bb = e.sub(o).mul(inv);
  const lo = nn(Q.min(aa, bb)), hi = nn(Q.max(aa, bb));
  return [nn(Q.max(nn(Q.max(lo.x, lo.y)), nn(Q.max(lo.z, f(0))))),
    nn(Q.min(nn(Q.min(hi.x, hi.y)), hi.z))];
}

/** R6 bisect arms 1-3: each is a single colorNode output, no Discard, no march. */
function marchDebugMaterial(mat: MeshBasicNodeMaterial, bag: Record<string, THREE.IUniform>,
  src: THREE.ShaderMaterial, arm: number): THREE.ShaderMaterial {
  mat.colorNode = FN(() => {
    if (arm === 6) return v4(vLocal.mul(f(0.1)), 1);
    if (arm === 7) return v4(nn(Q.vec3(H.extent.div(f(10)))), 1);
    const o = nn(uniforms.uCamLocal), rd = Q.normalize(vLocal.sub(o));
    const gp = Q.clamp(H.hemiOctEncode(Q.normalize(o)).mul(H.grid.sub(f(1))),
      v2(0, 0), v2(1, 1).mul(H.grid.sub(f(1))));
    const cell = H.pickFrame(gp, H.impBayer(nn(T.screenCoordinate.xy).add(f(71))));
    const fr = H.hemiOctDecode(cell.div(H.grid.sub(f(1))));
    const br = basisNodes(fr), r = br[0].toVar('impR'), u = br[1].toVar('impU');
    const rt = rayNodes(o, rd), t0 = rt[0].toVar('impT0'), t1 = rt[1].toVar('impT1');
    const entryUV = H.frameUV(o.add(rd.mul(t0)), r, u);
    if (arm === 1) return v4(Q.fract(entryUV), 1);
    if (arm === 2) return v4(nn(Q.vec3(t1.sub(t0).div(f(2).mul(H.extent)))), 1);
    const nd = uNormal.sample(H.atlasUVLod(cell, entryUV, f(0))).level(f(0));
    return v4(nn(Q.vec3(nd.a)), 1);
  })() as never;
  return finish(mat, bag, src);
}

/** Diagnostic: sample the NORMAL atlas at the picked hemi-oct cell centre (rgb + coverage). */
function atlasCellMaterial(mat: MeshBasicNodeMaterial, bag: Record<string, THREE.IUniform>,
  src: THREE.ShaderMaterial): THREE.ShaderMaterial {
  mat.colorNode = FN(() => {
    const o = nn(uniforms.uCamLocal);
    const gp = Q.clamp(H.hemiOctEncode(Q.normalize(o)).mul(H.grid.sub(f(1))),
      v2(0, 0), v2(1, 1).mul(H.grid.sub(f(1))));
    const cell = H.pickFrame(gp, H.impBayer(nn(T.screenCoordinate.xy).add(f(71))));
    const auv = H.atlasUVLod(cell, v2(0.5, 0.5), f(0));
    const nd = uNormal.sample(auv).level(f(0));
    return v4(nd.rgb, 1);
  })() as never;
  return finish(mat, bag, src);
}

/** Quick check: paint the raw atlas through the box UV (cells, not a flat colour). */
function rawAtlasMaterial(mat: MeshBasicNodeMaterial, bag: Record<string, THREE.IUniform>,
  src: THREE.ShaderMaterial): THREE.ShaderMaterial {
  mat.colorNode = FN(() => {
    const texel = uAlbedo.sample(nn(T.uv())).level(f(0));
    return v4(texel.rgb, 1);
  })() as never;
  return finish(mat, bag, src);
}

function makeMarchColor(instanced: boolean, array = false): N {
  // Captured NOW: the module texture nodes are reassigned by the next material built.
  const tA = uAlbedo, tN = uNormal, tX = uAux, aux = hasAux, samp = sampler(array);
  return FN(() => {
    const out = v4(v3(0, 0, 0), 1).toVar(), hit = nn(Q.bool(false)).toVar();
    const px = nn(T.screenCoordinate.xy);
    if (instanced) {
      // HAB H1: the signed keep is the SAME bayer4 the mesh dissolve uses. Positive =
      // draw when bayer <= keep; negative = draw when bayer > |keep| (the outgoing half).
      const k = vImpKeep, b = H.impBayer(px);
      const hide = Q.select(k.lessThan(f(0)), b.lessThanEqual(nn(Q.abs(k))), b.greaterThan(k));
      IF(nn(hide), () => { T.Discard(); });
    } else IF(H.impHash(px).greaterThan(uniforms.uDissolve), () => { T.Discard(); });
    const thrCov = Q.select(nn(uniforms.uDithMode).greaterThan(f(0.5)), H.impHash(px.add(f(17))), H.impBayer(px.add(f(17))));

    const o = instanced ? vCamLocal : nn(uniforms.uCamLocal), rd = nn(Q.normalize(vLocal.sub(o)));
    const gp = nn(Q.clamp(H.hemiOctEncode(nn(Q.normalize(o))).mul(H.grid.sub(f(1))),
      v2(0, 0), v2(1, 1).mul(H.grid.sub(f(1)))));
    const cell = H.pickFrame(gp, H.impBayer(px.add(f(71))));
    const fr = H.hemiOctDecode(cell.div(H.grid.sub(f(1))));
    const br = basisNodes(fr), r = br[0].toVar('impR'), u = br[1].toVar('impU');
    const rt = rayNodes(o, rd), t0 = rt[0].toVar('impT0'), t1 = rt[1].toVar('impT1');
    IF(t1.lessThanEqual(t0), () => { T.Discard(); });

    const duv = H.frameUV(o.add(rd.mul(t0)), r, u).mul(H.atlasPx.div(H.grid));
    const dx = nn(Q.dFdx(duv)), dy = nn(Q.dFdy(duv)), footprint = max2(dotv(dx, dx), dotv(dy, dy)).add(f(0.00000001));
    const lod = nn(Q.clamp(nn(Q.log2(footprint)).mul(f(0.5)).add(uniforms.uLodBias), 0, 4));
    // Crown fill: march and cut on at least mip IMP_FILL, so the leaf gaps baked into
    // the atlas (26 % opaque texels) close into a solid crown; colour keeps the fine mip.
    const fineLod = lod;
    const mlod = nn(Q.clamp(nn(Q.max(lod, f(IMP_FILL))), 0, 5)); // a floor: far views (lod >= fill) are unchanged
    const span = t1.sub(t0), shell = f(0.12), depthSpan = nn(Q.abs(dotv(rd, fr))).mul(span).div(nn(uniforms.uRadius));
    const steps = nn(Q.clamp(nn(Q.int(nn(Q.ceil(depthSpan.div(f(0.8).mul(shell)))))), 6, 40));
    const dt = span.div(nn(Q.float(steps)));
    const prev = t0.toVar(), inside = nn(Q.bool(false)).toVar();

    LOOP({ start: 0, end: steps, condition: '<=' }, ({ i }) => {
      const t = t0.add(dt.mul(f(i as never))), p = o.add(rd.mul(t)), uv = H.frameUV(p, r, u);
      IF(H.anyOutOfFrame(uv), () => { prev.assign(t); inside.assign(nn(Q.bool(false))); T.Continue(); });
      const nd = samp(tN, H.atlasUVLod(cell, uv, mlod), mlod);
      const sd = nn(Q.dot(fr, p)).div(nn(uniforms.uRadius));
      const ndZ = nd.b.div(nn(Q.max(nd.a, f(0.02))));
      const solid = nd.a.greaterThan(f(0.02))
        .and(sd.lessThanEqual(ndZ.sub(f(0.02))))
        .and(sd.greaterThanEqual(ndZ.sub(shell).sub(f(0.02))));
      IF(nn(i).equal(0).or(inside), () => { inside.assign(solid); prev.assign(t); T.Continue(); });
      IF(solid, () => {
        const lo = prev.toVar(), hi = t.toVar();
        LOOP({ start: 0, end: 6, name: 'k' }, () => {
          const mid = f(0.5).mul(lo.add(hi)), pm = o.add(rd.mul(mid));
          const nm = samp(tN, H.atlasUVLod(cell, H.frameUV(pm, r, u), mlod), mlod);
          const sm = nn(Q.dot(fr, pm)).div(nn(uniforms.uRadius));
          const nmZ = nm.b.div(nn(Q.max(nm.a, f(0.02))));
          IF(nm.a.greaterThan(f(0.02)).and(sm.lessThanEqual(nmZ.sub(f(0.02))))
            .and(sm.greaterThanEqual(nmZ.sub(shell).sub(f(0.02)))),
          () => { hi.assign(mid); }).Else(() => { lo.assign(mid); });
        });
        const ph = o.add(rd.mul(hi)), auv = H.atlasUVLod(cell, H.frameUV(ph, r, u), mlod);
        const fuv = H.atlasUVLod(cell, H.frameUV(ph, r, u), fineLod), fineA = samp(tA, fuv, fineLod);
        const hitN = samp(tN, auv, mlod), hitA = samp(tA, auv, mlod);
        // Coverage-preserving cut: mips average leaf alpha toward the gaps, so a fixed
        // stochastic threshold thins far crowns into scattered dots. Lower the threshold
        // with the mip level (IMP_COV_LOD per level) so a far crown keeps its solid fill.
        const covLod = nn(Q.clamp(f(1).sub(mlod.mul(f(IMP_COV_LOD))), 0, 1));
        IF(hitA.a.greaterThan(nn(Q.max(thrCov.mul(uniforms.uCoverage).mul(covLod), f(0.03)))), () => {
          const n = H.octDecode(hitN.rg.div(nn(Q.max(hitN.a, f(0.02)))));
          // Un-premultiply with a near-zero floor: the lowered far threshold admits thin
          // mip texels (a < 0.1) that the shared 0.10 floor would darken into a black rim.
          const albedo = Q.select(fineA.a.greaterThan(f(0.25)), fineA.rgb.div(nn(Q.max(fineA.a, f(0.02)))),
            hitA.rgb.div(nn(Q.max(hitA.a, f(0.02))))).toVar();
          const world = instanced ? instanceWorld(ph) : nn(T.modelWorldMatrix).mul(v4(ph, 1)).xyz;
          const viewZ = nn(T.cameraViewMatrix).mul(v4(world, 1)).z.negate();
          albedo.mulAssign(nn(uniforms.uShade).mul(uniforms.uTint));
          const lit = (aux ? (() => {
            // The baked normal is tree-local; the mesh shades with its instance-rotated normal.
            const nW = instanced ? nn(Q.vec3(Q.cos(vYaw).mul(n.x).add(Q.sin(vYaw).mul(n.z)), n.y,
              Q.sin(vYaw).mul(n.x).negate().add(Q.cos(vYaw).mul(n.z))))
              : nn(Q.normalize(nn(T.modelWorldMatrix).mul(v4(n, 0)).xyz));
            const ax = samp(tX, auv, mlod), cov = nn(Q.max(ax.a, f(0.02)));
            const depth = nn(Q.clamp(ax.r.div(cov), 0, 1)), leaf = nn(Q.clamp(ax.g.div(cov), 0, 1));
            const viewDir = nn(Q.normalize(nn(T.cameraPosition).sub(world)));
            return nn(LIGHT.impShadeTree(nW, albedo, world, viewDir, depth, leaf));
          })() : (() => {
            const key = nn(LIGHT.vegKeyLight(world.xz));
            const keyAO = key.mul(f(0.65).add(f(0.6).mul(f(0.35))));
            return nn(LIGHT.hemiLambertAO(n, albedo, nn(LIGHT.uKeyDir), keyAO,
              nn(LIGHT.uSkyColor), nn(LIGHT.uGroundColor), f(0.6)))
              .add(albedo.mul(key).mul(f(0.35)).mul(nn(Q.max(nn(Q.dot(n.negate(),
                nn(LIGHT.uKeyDir))), 0))));
          })()).toVar();
          lit.assign(nn(LIGHT.vegAtmosphere(lit, world, viewZ)));
          const clip = nn(T.cameraProjectionMatrix).mul(T.cameraViewMatrix).mul(instanced ? v4(world, 1) : nn(T.modelWorldMatrix).mul(v4(ph, 1)));
          nn(T.depth).assign(clip.z.div(clip.w));
          out.assign(v4(lit, 1)); hit.assign(nn(Q.bool(true)));
          T.Break();
        });
        inside.assign(nn(Q.bool(true)));
      });
      prev.assign(t);
    });
    IF(hit.not(), () => { T.Discard(); });
    return out;
  })();
}


/** Instance placement from iOrigin/iYaw/iScale; `view` adds the camera-local ray origin and
 *  the hand-off keep the colour march reads (the sun pass needs neither). */
function instancedPosition(view: boolean, array = false): N {
  return FN(() => {
    // B12: the mesh turns a tree by +yaw (lib/vegPlace.glsl x' = c x - s z); every rotation below is
    // written the other way, so the impostor showed ANOTHER side of its tree. Negating here aligns all.
    const origin = nn(T.attribute('iOrigin', 'vec3')), yaw = nn(T.attribute('iYaw', 'float')).negate();
    const sc = nn(T.attribute('iScale', 'float'));
    vLocal.assign(T.positionLocal);
    vOrigin.assign(origin); vYaw.assign(yaw); vScale.assign(sc);
    if (array) vLayer.assign(nn(T.attribute('iLayer', 'float')));
    const c = Q.cos(yaw), s = Q.sin(yaw);
    if (view) {
      vImpKeep.assign(nn(T.attribute('iKeep', 'float')));
      const rel = nn(T.cameraPosition).sub(origin);
      // inverse instance rotation/scale: camera into proxy-local space
      const lx = c.mul(rel.x).sub(s.mul(rel.z)).div(sc);
      const lz = s.mul(rel.x).add(c.mul(rel.z)).div(sc);
      vCamLocal.assign(nn(Q.vec3(lx, rel.y.div(sc), lz)));
    }
    const p = nn(T.positionLocal).mul(sc);
    return nn(Q.vec3(c.mul(p.x).add(s.mul(p.z)).add(origin.x), p.y.add(origin.y),
      s.mul(p.x).negate().add(c.mul(p.z)).add(origin.z)));
  })();
}

/** Proxy-local hit point -> world (the instance yaw/scale/origin the vertex stage applied). */
function instanceWorld(ph: N): N {
  const cy = Q.cos(vYaw), sy = Q.sin(vYaw), hp = ph.mul(vScale);
  return nn(Q.vec3(cy.mul(hp.x).add(sy.mul(hp.z)).add(vOrigin.x),
    hp.y.add(vOrigin.y), sy.mul(hp.x).negate().add(cy.mul(hp.z)).add(vOrigin.z)));
}

/** HAB S1: the field impostor in the sun's depth pass - the standard impostor shadow (UE
 *  Impostor Baker, agargaro/octahedral-impostor): the light camera draws the impostor with its
 *  own atlas. The light is orthographic, so the ray is the camera's -Z for every pixel; the
 *  frame is the atlas frame nearest the sun (the sun moves slowly, no per-pixel dither), one
 *  normal+depth sample cuts the crown stochastically by its leaf coverage, and the depth written
 *  is the baked crown surface along the sun ray. No march: one sample per shadow texel.
 *  Returns the depth material and the per-draw sync of its uniform nodes. */
export function impostorSunMaterial(bag: Record<string, THREE.IUniform>): { material: THREE.Material; sync: () => void } {
  const albedo = nn(Q.texture(bag.uAlbedo!.value as THREE.Texture));
  // Crown depth (.b) + coverage (.a): a vec3 pack keeps them in aux (its normal.b is the normal's z).
  const normal = nn(Q.texture((bag.uNormalVec3?.value ? bag.uAux! : bag.uNormal!).value as THREE.Texture));
  const mat = new MeshBasicNodeMaterial({ side: THREE.DoubleSide, depthWrite: true, depthTest: true, name: 'impostor.field.sun.tsl' });
  mat.colorWrite = false;
  (mat as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms = bag;
  const array = !!(bag.uNormal!.value as { isDataArrayTexture?: boolean }).isDataArrayTexture, samp = sampler(array);
  mat.positionNode = instancedPosition(false, array) as never;
  mat.colorNode = FN(() => {
    const fw = nn(nn(T.cameraWorldMatrix).mul(Q.vec4(0, 0, -1, 0))).xyz;
    const c = Q.cos(vYaw), s = Q.sin(vYaw), R = nn(uniforms.uRadius);
    const rd = nn(Q.normalize(Q.vec3(c.mul(fw.x).sub(s.mul(fw.z)), fw.y, s.mul(fw.x).add(c.mul(fw.z))))).toVar('sunRd');
    const o = vLocal.sub(rd.mul(R.mul(f(4)))).toVar('sunO');
    const gmax = H.grid.sub(f(1));
    const gp = nn(Q.clamp(H.hemiOctEncode(rd.negate()).mul(gmax), v2(0, 0), v2(1, 1).mul(gmax)));
    const cell = nn(Q.clamp(nn(Q.floor(gp.add(f(0.5)))), v2(0, 0), v2(1, 1).mul(gmax))).toVar('sunCell');
    const fr = nn(H.hemiOctDecode(cell.div(gmax))).toVar('sunFr');
    const br = basisNodes(fr), r = br[0].toVar('sunR'), u = br[1].toVar('sunU');
    const den = nn(Q.min(dotv(fr, rd), f(-0.05))), fo = dotv(fr, o);
    const uv = nn(H.frameUV(o.sub(rd.mul(fo.div(den))), r, u)).toVar('sunUv');
    IF(nn(H.anyOutOfFrame(uv)), () => { T.Discard(); });
    // Stochastic coverage cutout: a texel blocks the sun with the probability of the baked leaf
    // coverage (fixed bayer per shadow texel, no shimmer), so light passes through the crown
    // in proportion to its gaps and the receiver's PCF turns it into dapple.
    // Parallax: the frame is the baked view NEAREST the sun, not the sun itself, so the uv on the
    // pivot plane is off by depth x tan(sun-to-frame angle) (~1-2 m on the ground). Two fixed-point
    // steps move the lookup to the baked crown surface along the sun ray, as the colour march does.
    const at = (q: N): N => samp(normal, H.atlasUVLod(cell, q, f(SUN_MIP)), f(SUN_MIP));
    const zOf = (q: N): N => q.b.div(nn(Q.max(q.a, f(0.02))));
    const onSurface = (q: N): N => nn(H.frameUV(o.add(rd.mul(zOf(q).mul(R).sub(fo).div(den))), r, u));
    const uv2 = onSurface(at(onSurface(at(uv)))).toVar('sunUv2');
    IF(nn(H.anyOutOfFrame(uv2)), () => { T.Discard(); });
    const nd = at(uv2).toVar('sunNd');
    IF(nd.a.lessThanEqual(nn(Q.max(H.impBayer(nn(T.screenCoordinate.xy)), f(0.05)))), () => { T.Discard(); });
    const ndZ = zOf(nd);
    const world = instanceWorld(o.add(rd.mul(ndZ.mul(R).sub(fo).div(den))));
    const clip = nn(T.cameraProjectionMatrix).mul(T.cameraViewMatrix).mul(v4(world, 1));
    // three's depth.assign() only BUILDS the write; without toStack() it is dropped and the map keeps the
    // proxy BOX's depth (user 12-31: every crown stood in its own box's shadow, 7 m too near the sun).
    (nn(T.depth).assign(clip.z.div(clip.w)) as unknown as { toStack(): void }).toStack();
    return v4(v3(0, 0, 0), 1);
  })() as never;
  const sync = makeSync(bag.uNormalVec3?.value ? { ...bag, uNormal: bag.uAux! } : bag, albedo, normal); // depth source
  sync();
  return { material: mat as unknown as THREE.Material, sync };
}

/** Install the per-draw sync and release the GLSL program. */
function finish(mat: MeshBasicNodeMaterial, bag: Record<string, THREE.IUniform>,
  src: THREE.ShaderMaterial): THREE.ShaderMaterial {
  const sync = makeSync(bag, uAlbedo, uNormal);
  sync();
  (mat.userData as Record<string, unknown>).tslSync = sync;
  src.dispose();
  return mat as unknown as THREE.ShaderMaterial;
}

/** Convert ONE impostor material. The caller installs the returned mesh's sync hook. */
export function impostorTslMaterial(src: THREE.ShaderMaterial): THREE.ShaderMaterial {
  const bag = src.uniforms as Record<string, THREE.IUniform>, probe = new URLSearchParams(pageSearch());
  const albedoTex = bag.uAlbedo?.value as THREE.Texture, normalTex = bag.uNormal?.value as THREE.Texture;
  if (probe.get('impFlip') === '0') { albedoTex.flipY = false; normalTex.flipY = false; }
  uAlbedo = Q.texture(albedoTex);
  uNormal = Q.texture(normalTex);
  setAux(bag, albedoTex);
  const mat = new MeshBasicNodeMaterial({ side: src.side, transparent: src.transparent,
    depthWrite: true, depthTest: true });
  mat.name = 'impostor.hand.tsl';
  (mat as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms = bag;
  // three's own projection: no generated gl_Position and no -1..1 clip convention.
  mat.positionNode = FN(() => { vLocal.assign(T.positionLocal); return nn(T.positionLocal); })() as never;

  if (probe.get('impRawAtlas') === '1') return rawAtlasMaterial(mat, bag, src);
  if (probe.get('impAtlasCell') === '1') return atlasCellMaterial(mat, bag, src);
  const arm = Number(probe.get('impDbg') ?? 0);
  if (arm > 0) {
    if (arm < 8) return marchDebugMaterial(mat, bag, src, arm);
  }

    mat.colorNode = makeMarchColor(false) as never;
  return finish(mat, bag, src);
}

/** Per-draw bag sync: generated TSL uniform nodes are per-variant singletons. */
export function bindImpostorSync(mesh: THREE.Object3D, material: THREE.Material): void {
  const sync = (material.userData as Record<string, unknown>).tslSync;
  if (typeof sync === 'function') mesh.onBeforeRender = () => {
    (sync as () => void)();
    const ud = mesh.userData as Record<string, unknown>;
    ud.syncCount = ((ud.syncCount as number | undefined) ?? 0) + 1;
  };
}

/** R6g: ONE draw for N impostors; placement comes from iOrigin/iYaw/iScale attributes. */
export function impostorInstancedMaterial(src: THREE.ShaderMaterial, arrays?: AtlasArrays): THREE.ShaderMaterial {
  const bag = src.uniforms as Record<string, THREE.IUniform>;
  // K2: atlas arrays = every variant in one draw, in the unit proxy space (R = 1); the sun
  // caster built from this bag after it inherits the same arrays and layer attribute.
  if (arrays) {
    bag.uAlbedo!.value = arrays.albedo; bag.uNormal!.value = arrays.normal; bag.uAux = { value: arrays.aux };
    bag.uRadius!.value = 1; bag.uExtent!.value = 1.05;
  }
  uAlbedo = Q.texture(bag.uAlbedo!.value as THREE.Texture);
  uNormal = Q.texture(bag.uNormal!.value as THREE.Texture);
  setAux(bag, bag.uAlbedo!.value as THREE.Texture);
  const mat = new MeshBasicNodeMaterial({ side: src.side, transparent: src.transparent,
    depthWrite: true, depthTest: true });
  mat.name = 'impostor.instanced.tsl';
  (mat as unknown as { uniforms: Record<string, THREE.IUniform> }).uniforms = bag;
  mat.positionNode = instancedPosition(true, !!arrays) as never;
  mat.colorNode = makeMarchColor(true, !!arrays) as never;
  const sync = makeSync(bag, uAlbedo, uNormal);
  sync();
  (mat.userData as Record<string, unknown>).tslSync = sync;
  src.dispose();
  return mat as unknown as THREE.ShaderMaterial;
}
