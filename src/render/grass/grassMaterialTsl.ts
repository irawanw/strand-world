/* grassMaterialTsl.ts - W1: WebGPU grass materials. One material per variant,
 * all maths from build-time generated grass.vert.glsl (tools/glsl2tsl.mjs).
 * main() is mirrored 1:1: the stage order, `up = position.y`, the early rejects
 * (clip-space (0,0,2,1)) and clip output via vertexNode, not local positionNode.
 */
import * as THREE from 'three';
import { valueNodes } from '../shared/tslUniformValue';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { Fn, If, attribute, bool, cameraProjectionMatrix, cameraViewMatrix, clamp, float, floor, max, mix, mod,
  normalize, positionGeometry, select, smoothstep, sqrt, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { uOccInvSize, uOccOn, uOccOrigin, uOccTex } from '../ground/plantOccMask';
import { bladeTallTsl, paintOf, turfTintTsl } from '../tsl/landLookTsl';
import { GROUND_SURFACE_ON, groundLedgeTsl } from '../tsl/groundSurfaceTsl';
import { TERRAIN_TSL } from '../tsl/terrainSharedTsl';
import { reliefDyTsl } from '../tsl/groundReliefTsl';
import * as GRASS from '../../shaders/grass.vert.glsl?tsl&variant=grass';
import * as MOSS from '../../shaders/grass.vert.glsl?tsl&variant=moss';
import * as NEAR from '../../shaders/grass.vert.glsl?tsl&variant=near';
import type { GrassAtlas } from './grassAtlas';
import type { GrassArms, GrassMaterialSet } from './grassMaterial';
import { createNearMaterial, grassUniformBag, sharedUniforms } from './grassMaterial';
import type { GrassKindTuning } from '../../config/grass';
import { GRASS_V1 } from '../../config/grass';
import { GRASS_A2C, bindFragUniforms, shadeBlade, type FragVaryings } from './grassFragTsl';

type Gen = typeof GRASS;
type Bag = Record<string, { value: unknown }>;
let liveBags: Array<[Gen, Bag]> = [];

/** Farthest any vertex of a blade gets from its root: the 0.75 m height ceiling, its near boost and lean. */
const BLADE_REACH_M = 1.6;
/** False only when a BLADE_REACH_M ball at the root is outside a side plane of THIS pass's camera. */
function rootInView(root: Node<'vec3'>): Node<'bool'> {
  const v = cameraViewMatrix.mul(vec4(root, 1)).xyz.toVar();
  // the matrix's own x and y scales (its first two columns), without a matrix-element read
  const px = cameraProjectionMatrix.mul(vec4(1, 0, 0, 0)).x, py = cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y;
  const side = (k: Node<'float'>, a: Node<'float'>): Node<'bool'> =>
    k.abs().mul(a.abs()).lessThanEqual(v.z.negate().add(sqrt(k.mul(k).add(1)).mul(BLADE_REACH_M)));
  return side(px, v.x).and(side(py, v.y));
}

function makeGlue(gen: Gen, name: string): THREE.ShaderMaterial {
  /* One assignable varying per GLSL varying: values are computed once in the
   * vertex stage and consumed by the full fragment stage in grassFragTsl. */
  const vv = {
    up: varyingProperty('float', 'vUp'), colour: varyingProperty('vec3', 'vColour'),
    across: varyingProperty('float', 'vAcross'), round: varyingProperty('vec3', 'vRound'),
    normal: varyingProperty('vec3', 'vNormal'), world: varyingProperty('vec3', 'vWorld'),
    viewZ: varyingProperty('float', 'vViewZ'), keep: varyingProperty('float', 'vKeep'),
    skyAo: varyingProperty('float', 'vSkyAo'), coin: varyingProperty('float', 'vCoin'),
  };
  const vertex = Fn(() => {
    /* 01-01: grass.vert.glsl RETURNS at each reject; the port computed every stage for every vertex
     * and only then hid the blade (the near tier alone was ~8 ms of GPU). The nested Ifs are those
     * returns. A blade is one run of vertices, so a whole GPU batch skips together. */
    const out = vec4(0, 0, 2, 1).toVar(); // outside the clip volume until accepted
    const bl = gen.bladeZero().toVar();
    // vCoin hashes below; NEAR has no iIdx/aBlade attributes (#defines from aSlot).
    const slot = attribute('aSlot', 'float');
    const idx = gen.iIdx ?? vec2(mod(slot, 1024), floor(slot.div(1024)));
    // The void stages are generated as Fn( fn, 'void' ) (tools/glsl2tsl.mjs), so TSL stacks each call
    // in order; the bool stages are read through .toVar() so they are emitted before the next stage runs.
    If(gen.bladePlace(bl).toVar(), () => {
    If(gen.bladeMossField(bl).toVar(), () => {
    If(gen.bladeGround(bl).toVar(), () => {
      // User 12-28: the SAME relief the near terrain is displaced by (groundReliefTsl),
      // so every blade stands on the bump under it. The atlas holds no relief.
      bl.get('groundY').addAssign(reliefDyTsl(bl.get('xz'), bl.get('groundY'), float(1)));
      const root = vec3(bl.get('xz').x, bl.get('groundY'), bl.get('xz').y).toVar();
      If(rootInView(root), () => {
        out.assign(bladeBody(bl, root, idx, slot));
      });
    }); }); });
    return out;
  });
  /** Every stage after the ground: fills the varyings, returns the clip position. */
  const bladeBody = (bl: ReturnType<Gen['bladeZero']>, root: Node<'vec3'>, idx: Node<'vec2'>, slot: Node<'float'>): Node<'vec4'> => {
    let keep: Node<'bool'> = bool(true);
    // steep faces: blades on the ledges and in the cracks, none on the stone (the paint's
    // own rock field, tsl/groundSurfaceTsl)
    if (name !== 'moss' && GROUND_SURFACE_ON) {
      const bare = groundLedgeTsl(root, bl.get('gN'), TERRAIN_TSL);
      keep = keep.and(gen.grassHash(idx, gen.aBlade ?? slot, 5.1).x.greaterThan(bare.mul(0.97)));
    }
    gen.bladeFormFlags(bl);
    gen.bladeBaseHeight(bl);
    gen.bladeFades(bl);
    gen.bladeStem(bl);
    gen.bladeDryness(bl);
    gen.bladeFinalHeight(bl);
    if (name !== 'moss') {
      const tall = bladeTallTsl(bl.get('gN').y).toVar();
      bl.get('height').assign(bl.get('height').mul(tall));
      bl.get('stemH').assign(bl.get('stemH').mul(tall));
    }
    // PT.15 CP1b-occ: plants make room - cull the footprint core (hash-dithered
    // edge), shorten the ring to 45%. Moss keeps growing under plants (build-time
    // guard); ?gocc=0 zeroes uOccOn so occ reads 0 and the sward is unchanged.
    if (name !== 'moss') {
      const occHash = gen.grassHash(idx, gen.aBlade ?? slot, 3.7).x;
      const occ = uOccTex.sample(bl.get('xz').sub(uOccOrigin).mul(uOccInvSize)).r.mul(uOccOn);
      keep = keep.and(occ.lessThan(float(0.85).add(occHash.mul(0.15))));
      bl.get('height').assign(bl.get('height').mul(mix(float(1), float(0.45), smoothstep(0.2, 0.85, occ))));
    }
    gen.bladeLeafFrame(bl);
    gen.bladeWidth(bl);
    const fr = gen.bladeFrame(bl);
    const up = positionGeometry.y;
    const row = gen.bladeRow(bl, up);
    const p = gen.bladeVertex(bl, fr, row);
    const land = TERRAIN_TSL.field.sample(bl.get('xz').mul(TERRAIN_TSL.fieldInv).add(0.5)).level(float(0)).w;
    const colour = gen.bladeColour(bl, row.get('up'), row.get('upB')).mul(turfTintTsl(paintOf(land), bl.get('gN').y));
    const nGeom = normalize(gen.bladeNormal(bl, fr, up));
    vv.up.assign(row.get('upB'));
    vv.colour.assign(colour);
    vv.across.assign(positionGeometry.x);
    vv.round.assign(fr.get('right').mul(gen.uRoundScale).mul(float(1).sub(gen.uKind)).mul(float(0.4)));
    vv.normal.assign(nGeom);
    vv.world.assign(p);
    vv.viewZ.assign(cameraViewMatrix.mul(vec4(p, 1)).z.negate());
    // vKeep is the FAR-EDGE fade (grass.vert.glsl), not the cull bool.
    vv.keep.assign(mix(clamp(gen.uFarM.sub(bl.get('d')).div(max(gen.uFadeM, 1e-3)), 0, 1), 1, bl.get('shortKind')));
    // vCoin = grassHash(iIdx, aBlade, 7.13).z (slot/idx declared at the Fn top).
    vv.coin.assign(gen.grassHash(idx, gen.aBlade ?? slot, 7.13).z);
    vv.skyAo.assign(gen.horizonAmbient(bl.get('xz')));
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(p, 1));
    return select(keep, clip, vec4(0, 0, 2, 1));
  };
  const v: FragVaryings = { ...vv };
  const fragment = Fn(() => shadeBlade(v));
  const mat = new MeshBasicNodeMaterial({ side: 2 /* DoubleSide */, fog: false });
  mat.name = `grass.tsl.${name}`;
  mat.vertexNode = vertex();
  mat.colorNode = fragment();
  /* X10SEA_R3 R2: the fragment's alpha is the fade coverage (grassFragTsl GRASS_A2C),
   * resolved by the scene target's MSAA samples instead of a screen-door discard. */
  mat.alphaToCoverage = GRASS_A2C;
  return mat as unknown as THREE.ShaderMaterial;
}

/** Only shapes TSL uniform nodes accept; arrays / colours would change the
 * generated uniform struct and break every .z/.w reference. */
function bindable(v: unknown): unknown {
  // TSL uniform nodes take numbers, vectors, colours (as vec3), matrices and
  // flat numeric arrays. A skipped value reads 0 -> normalize(0) = NaN.
  // Detect Color structurally: `constructor.name` is mangled in the minified build,
  // which left Color objects in vec3 uniforms and made them read zero on WebGPU.
  if (v && typeof v === 'object' && (v as { isColor?: boolean }).isColor === true) {
    const c = v as unknown as { r: number; g: number; b: number };
    return new THREE.Vector3(c.r, c.g, c.b);
  }
  if (Array.isArray(v) && v.length === 4 && typeof v[0] === 'number') return new THREE.Vector4(v[0], v[1], v[2], v[3]);
  return v;
}
function usable(v: unknown): boolean { return v !== undefined && v !== null; }
const nodesOf = new Map<object, ReturnType<typeof valueNodes>>();
function copyLive(): void {
  for (const [mod, bag] of liveBags) {
    let nodes = nodesOf.get(mod);
    if (!nodes) { nodes = valueNodes(mod); nodesOf.set(mod, nodes); }
    for (const [name, node] of nodes) {
      const src = bag[name];
      if (src && usable(src.value)) node.value = bindable(src.value);
    }
  }
  const first = liveBags[0];
  if (first) bindFragUniforms(first[1]);
}

export function createGrassMaterialsTsl(
  atlas: GrassAtlas, arms: GrassArms = {}, kind?: GrassKindTuning
): GrassMaterialSet {
  const blade = (kind ?? GRASS_V1.grass) as GrassKindTuning;
  /* One bag per generated variant, exactly like createGrassMaterials(): the MOSS
   * program must read GRASS_V1.moss with isMoss=true, not the blade's bag. */
  /* WebGL shares ONE per-frame uniform object across every material (mats.u is
   * that object, written by updateUniforms). Do the same here: a fresh shared
   * bag per variant would leave uCamXZ at (0,0) and cull every blade. */
  const shared = sharedUniforms(atlas, 0);
  const bag = grassUniformBag(atlas, blade, false, arms, blade, shared) as unknown as Bag;
  const mossBag = grassUniformBag(atlas, GRASS_V1.moss, true, arms, blade, shared) as unknown as Bag;
  // The NEAR program needs the lattice-only uniforms (uWinMin, uNearTile, ...)
  // that only createNearMaterial supplies — use its bag verbatim, 1:1.
  const nearBag = createNearMaterial(arms).uniforms as unknown as Bag;
  liveBags = [[GRASS, bag], [MOSS, mossBag], [NEAR, nearBag]];
  copyLive();
  const stand = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  stand.needsUpdate = true;
  for (const mod of [GRASS, MOSS, NEAR])
    for (const node of Object.values(mod))
      if (node && typeof node === 'object' && (node as { isTextureNode?: boolean }).isTextureNode === true &&
          (node as { value?: unknown }).value == null)
        (node as { value: unknown }).value = stand;
  // Guard against 'unset = 0': a generated uniform with no bag entry silently
  // gives NaN blades. Print the exact missing list at boot.
  const missing = Object.entries(GRASS).filter(([n, node]) => n.startsWith('u') && node &&
    typeof node === 'object' && 'value' in node && !(n in bag)).map(([n]) => n);
  if (missing.length) console.error('[grass TSL] unbound uniforms:', missing.join(', '));
  const grass = makeGlue(GRASS, 'blade'), turf = makeGlue(GRASS, 'turf');
  const moss = makeGlue(MOSS, 'moss'), near = makeGlue(NEAR, 'near');
  void float; void near;
  return {
    grass, moss, turf, near,
    u: bag as unknown as GrassMaterialSet['u'],
    nearU: nearBag as unknown as GrassMaterialSet['u'],
    dispose() { for (const m of [grass, moss, turf, near]) m.dispose(); }
  } as unknown as GrassMaterialSet;
}

/** TSL binds values, not the U bag: refresh the uniform nodes once per frame. */
export function syncGrassTsl(): void { copyLive(); }
