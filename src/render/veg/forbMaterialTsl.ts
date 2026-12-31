/* forbMaterialTsl.ts - W4a: the WebGPU twin of the forb (flower) card material.
 * Purpose: draw the same instanced rosettes/stems/heads as forbMaterial.ts, with
 * the GLSL stages generated from the SAME .glsl files (tools/glsl2tsl.mjs) and
 * main() mirrored function by function. The CPU streaming system is unchanged.
 * Inputs: the same uniform bag createForbMaterial() builds (U + FORBS_V1).
 * Outputs: one NodeMaterial whose vertexNode/fragmentNode drive the forb mesh.
 * Invariants: every silhouette discard and albedo term comes from a generated
 * GLSL function, so a knob cannot drift between the two backends. The head
 * branches are single-exit in GLSL because the generator ignores early return.
 * How to change safely: edit forb.{vert,frag}.glsl and rerun the paired plate. */
import { reliefDyTsl } from '../tsl/groundReliefTsl';
import * as THREE from 'three';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import {
  Discard, Fn, If, abs, cameraPosition, cameraProjectionMatrix, cameraViewMatrix,
  clamp, dot, float, floor, fract, frontFacing, length, max, mix, normalize, pow, select,
  screenCoordinate, smoothstep, step, vec2, vec3, vec4,
} from 'three/tsl';
import * as VERT from '../../shaders/forb.vert.glsl?tsl&variant=base';
import * as FRAG from '../../shaders/forb.frag.glsl?tsl&variant=base';
import { createForbMaterial } from './forbMaterial';
import { bayer4 } from '../shared/ditherTsl';
import { bindable } from '../shared/tslUniformValue';

type Bag = Record<string, { value: unknown }>;

/** The generated modules each own their uniform nodes; both must be fed. */
const modules = [VERT, FRAG] as unknown as Array<Record<string, unknown>>;
let liveBag: Bag | null = null;

/** TSL nodes take numbers, vectors and textures, never THREE.Color/arrays. */
/** Copy the shared bag into every generated uniform/texture node. */
function copyLive(): void {
  if (!liveBag) return;
  for (const mod of modules) {
    for (const [name, node] of Object.entries(mod)) {
      const src = liveBag[name];
      if (!src || !node || typeof node !== 'object') continue;
      const n = node as { value?: unknown; isTextureNode?: boolean };
      if (n.isTextureNode === true && src.value != null) n.value = bindable(src.value);
      else if ('value' in n && src.value !== undefined) n.value = bindable(src.value);
    }
  }
}

/** The vertex half of forb.vert.glsl main(): stages in the same order. */
function vertexNode() {
  // Use the generated module's attribute nodes - a second node with the same
  // name emits a duplicate WGSL binding and leaves aSeed unresolved.
  const aPart = VERT.aPart;
  const aT = VERT.aT;
  const f = VERT.makeFrame().toVar();
  const s = VERT.makeStem(f, aT).toVar();
  const p = f.get('base').toVar();
  const n = f.get('up').toVar();
  const col = VERT.uLeafCol.toVar();
  const vup = float(0).toVar();
  const alive = float(1).toVar();
  If(aPart.lessThan(0.5), () => { VERT.leafPart(f, p, n, vup, col, alive); })
    .ElseIf(aPart.lessThan(1.5), () => { VERT.stemPart(f, s, p, n, vup, col, alive); })
    .Else(() => { VERT.headPart(f, s, p, n, vup, col, alive); });

  // The head owns the in-plane basis; leaves and stems get a safe copy.
  If(aPart.lessThan(1.5), () => {
    FRAG.vTanA.assign(n); FRAG.vTanB.assign(n); FRAG.vBunch.assign(float(0));
  });
  p.assign(mix(f.get('base'), p, alive));
  n.assign(mix(f.get('up'), n, alive));
  If(aPart.lessThan(1.5), () => {
    p.assign(f.get('base').add(p.sub(f.get('base')).mul(mix(1, 2, VERT.uDbg))));
  });

  const d = length(f.get('base').xz.sub(cameraPosition.xz));
  FRAG.vHeadDist.assign(d);
  const grow = float(1).sub(smoothstep(VERT.uFarFade.x, VERT.uFarFade.y, d)).mul(VERT.uAglFade);
  p.assign(mix(vec3(f.get('base').x, f.get('base').y, f.get('base').z), p, grow));
  // User 12-28: the plant rides the SAME near-ground relief as terrain and grass.
  p.addAssign(vec3(0, reliefDyTsl(f.get('base').xz, f.get('base').y), 0));
  FRAG.vKeep.assign(select(f.get('base').y.greaterThanEqual(VERT.uMinY), float(1), float(0)));

  const dry = smoothstep(VERT.uMacroBakeM.x, VERT.uMacroBakeM.y, VERT.groundMacro(f.get('base').xz).y);
  const wilt = dry.mul(VERT.uDryMix).mul(select(aPart.lessThan(1.5), float(1), VERT.uHeadDryMul));
  const wilted = mix(col, col.mul(vec3(0.62, 0.66, 0.45)).add(vec3(0.05, 0.045, 0.02)), wilt);
  col.assign(wilted.mul(float(1).add(VERT.uColourJit.mul(f.get('sz').w))));

  FRAG.vWorld.assign(p); FRAG.vNormal.assign(n); FRAG.vUp.assign(vup); FRAG.vColour.assign(col);
  const aSide = VERT.aSide;
  const aSeed = VERT.aSeed;
  FRAG.vUv.assign(select(aPart.greaterThan(1.5), VERT.headUv, vec2(aT, aSide)));
  FRAG.vPart.assign(aPart);
  FRAG.vSpecies.assign(floor(aSeed));
  FRAG.vSeed.assign(fract(aSeed));
  FRAG.vViewZ.assign(cameraViewMatrix.mul(vec4(p, 1)).z.negate());
  const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1));
  return clip;
}

/** The fragment half of forb.frag.glsl main(), stage by stage. */
function fragmentNode() {
  const v = FRAG;
  // The generated dissolve Fns capture gl_FragCoord outside the stage stack,
  // which the WGSL backend rejects. Use the same 4x4 dither built from this
  // stage's own screenCoordinate, including for the near-head hand-offs.
  const px = vec2(screenCoordinate.x, screenCoordinate.y.oneMinus());
  If(v.vKeep.lessThan(1).and(bayer4(px).greaterThan(v.vKeep)), () => { Discard(); });
  // A head mesh keeps exactly the pixels this card gives up (complementary
  // bayer test, same fade band), so one flower head is drawn exactly once.
  const handoff = (u: Node<'vec3'>, lo: number, hi: number): void => {
    If(u.x.greaterThan(0).and(v.vPart.greaterThan(1.5))
      .and(v.vSpecies.greaterThanEqual(lo)).and(v.vSpecies.lessThan(hi)), () => {
      const keep = float(1).sub(smoothstep(u.y, u.z, v.vHeadDist)).mul(u.x);
      If(bayer4(px).lessThanEqual(keep), () => { Discard(); });
    });
  };
  handoff(v.uNearHead, 0.5, 1.5);     // daisy (species 1)
  handoff(v.uNearDand, 0, 0.5);       // dandelion (species 0)
  handoff(v.uNearYarrow, 1.5, 2.5);   // yarrow (species 2)
  handoff(v.uNearPoppy, 2.5, 3.5);    // poppy (species 3)
  const albedo = v.vColour.mul(mix(v.uRootShade, v.uTipShade, v.vUp)).toVar();
  const headNrm = v.vNormal.toVar();
  If(v.vPart.greaterThan(1.5), () => {
    albedo.assign(v.headAlbedo(albedo, headNrm));
    If(frontFacing.not().and(v.vSpecies.lessThan(0.5)), () => {
      albedo.mulAssign(v.uDandParasol.y.mul(vec3(0.9, 1.0, 0.66)));
    });
  }).ElseIf(v.vPart.lessThan(0.5), () => { albedo.assign(v.leafAlbedo(albedo)); });
  albedo.assign(v.wetAlbedo(albedo, v.vNormal.y));

  const viewDir = normalize(cameraPosition.sub(v.vWorld)).toVar();
  const base = vec3(select(v.vPart.greaterThan(1.5), headNrm, v.vNormal)).toVar();
  const n = vec3(base.mul(float(select(dot(base, viewDir).lessThan(0), -1, 1)))).toVar();
  const ao = float(select(v.vPart.greaterThan(1.5), 1, mix(v.uRootAo, float(1), v.vUp)));
  const key = v.vegShadowKey(v.vegKeyLight(v.vWorld.xz), v.vWorld);
  const hl = max(dot(n, v.uKeyDir).mul(0.5).add(0.5), 0).toVar();
  const diffuse = float(select(v.vPart.greaterThan(1.5),
    mix(v.uHeadDiffuseFloor, float(1), hl.mul(hl)), hl.mul(hl))).toVar();
  const nAmb = normalize(n.add(vec3(0, 1.5, 0)));
  const amb = mix(v.uGroundColor, v.uSkyColor, nAmb.y.mul(0.5).add(0.5))
    .mul(clamp(ao, 0, 1)).mul(v.horizonAmbient(v.vWorld.xz)).toVar();
  If(v.vPart.greaterThan(1.5), () => { amb.mulAssign(float(1.2)); })
    .ElseIf(v.vPart.greaterThan(0.5), () => { amb.mulAssign(v.uStemAmb); });
  const lit = albedo.mul(amb.add(key.mul(diffuse))).toVar();

  If(v.vPart.greaterThan(1.5), () => {
    const edgeOn = float(1).sub(abs(float(dot(normalize(base), viewDir))));
    lit.mulAssign(mix(float(1), v.uHeadEdgeShade, smoothstep(v.uHeadEdgeFrom, float(1), edgeOn)));
  });
  const back = pow(max(dot(viewDir, v.uKeyDir.negate()), 0), 2);
  lit.addAssign(key.mul(albedo).mul(
    v.uTranslucency.mul(v.vUp).mul(float(0.35).add(float(0.65).mul(back))).mul(step(v.vPart, float(0.5)))
    .add(v.uPlumeB.y.mul(back).mul(step(float(3.5), v.vSpecies)).mul(step(float(1.5), v.vPart)))
  ));
  let out = v.vegAtmosphere(lit, v.vWorld, v.vViewZ);
  // The GLSL twin grades the ENCODED dandelion head after tonemapping. In the
  // post path the curve runs later, so grade the linear head the same way here.
  If(v.vPart.greaterThan(1.5).and(v.vSpecies.lessThan(0.5)), () => {
    const l = dot(out, vec3(0.2126, 0.7152, 0.0722));
    out = max(mix(vec3(l), out, v.uGrade.x), vec3(0)).mul(v.uGrade.y);
    out = vec3(out.x, out.y.mul(v.uGrade.w), out.z.add(v.uGrade.z).add(v.uCardBlueExtra));
  });
  return vec4(out, 1);
}

/** One material per forb draw, the same uniform object as createForbMaterial(). */
export function createForbMaterialTsl(): { material: THREE.ShaderMaterial; u: Bag } {
  const base = createForbMaterial();
  liveBag = base.uniforms as unknown as Bag;
  copyLive();
  const mat = new MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
  mat.name = 'forb.tsl';
  // The system (and nearHeadMaterial) write through .uniforms; keep the same bag.
  (mat as unknown as { uniforms: Bag }).uniforms = liveBag;
  // Fn() establishes the TSL build stack that If() needs.
  mat.vertexNode = Fn(() => vertexNode())() as never;
  mat.colorNode = Fn(() => fragmentNode())() as never;
  return { material: mat as unknown as THREE.ShaderMaterial, u: liveBag };
}

/** System writes uAglFade/uDbg into the GLSL bag; TSL nodes need a per-frame copy. */
export function syncForbTsl(): void { copyLive(); }

/** WebGPU caps vertex buffers at 8; the template's four scalar attributes are
 * packed into one vec4 so the same mesh draws on both backends. */
export function packForbTemplate(geo: THREE.BufferGeometry): void {
  const names = ['aPart', 'aIdx', 'aT', 'aSide'] as const;
  const attrs = names.map((n) => geo.getAttribute(n));
  if (attrs.some((a) => !a)) return; // already packed / a different template
  const n = attrs[0]!.count;
  const packed = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    packed[i * 4] = attrs[0]!.getX(i);
    packed[i * 4 + 1] = attrs[1]!.getX(i);
    packed[i * 4 + 2] = attrs[2]!.getX(i);
    packed[i * 4 + 3] = attrs[3]!.getX(i);
  }
  geo.setAttribute('aTpl', new THREE.BufferAttribute(packed, 4));
  for (const name of names) geo.deleteAttribute(name);
}
