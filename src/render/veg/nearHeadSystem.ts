/* nearHeadSystem.ts - the real-geometry flower heads within a few metres
 * (docs/G12_FLOWERS.md 4): one instanced draw per species template - the daisy's
 * ray-and-disc head (nearHeadGeometry) and the dandelion's strap pompom
 * (nearHeadDandelionGeometry) - over the heads the forb field already picked.
 * Purpose: a painted card stops reading as a flower as soon as it is wide
 *   enough to study. Close in, the head is geometry - a cap of disc florets
 *   ringed by curved ray florets - and the card gives up exactly the pixels the
 *   mesh takes, on the same bayer threshold, so the head is drawn once.
 * Inputs: the ForbSystem's live instance buffers (this system never places a
 *   plant of its own), the camera, Config's `?nh`/`?nhDbg` arms.
 * Outputs: the instanced head meshes in the scene, plus the forb material's
 *   uNearHead / uNearDand hand-off uniforms (active x AGL fade, from, to).
 * Invariants:
 *   - with `?nh=0` the mesh is hidden, uActive stays
 *     0 and uNearHead stays (0, from, to);
 *   - two species draw geometry: the DAISY (packed species 1) and the DANDELION
 *     (0), each on its own template and fade band; the yarrow (2) is a corymb of
 *     many small flowers and stays a card;
 *   - one instance per (plant, STEM), aIdx = stem * geometry.headQuads, so a
 *     multi-stem daisy keeps a head on every stem the card drew;
 *   - the instance list is a FILTER of the forb buffers in their own order
 *     (nearest cells first), so a head never re-rolls as the camera walks and
 *     nothing here re-rolls a plant (the B2 identity rule);
 *   - the window (radiusM) must contain the fade band (fadeToM), or a head
 *     dissolves with no instances left to draw it.
 * How to change safely: each shape lives in its own geometry module and vertex
 *   shader (nearHeadGeometry/forbHead.*, nearHeadDandelionGeometry/
 *   forbHeadDandelion.*), its paint in the matching fragment shader, and its
 *   numbers in config/forbNearHead.ts and config/forbNearHeadDandelion.ts.
 *   This file only picks, uploads and gates. */
import * as THREE from 'three';
import { FORBS_V1 } from '../../config/forbs';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import { NEAR_HEAD_DANDELION_V1 } from '../../config/forbNearHeadDandelion';
import { NEAR_HEAD_YARROW_V1 } from '../../config/forbNearHeadYarrow';
import { WATER_V1 } from '../../config/water';
import type { Config } from '../../core/config';
import type { System } from '../../app/systems';
import type { Params } from '../../app/params';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import {
  createNearHeadCapsMaterial,
  createNearHeadDandelionMaterial,
  createNearHeadMaterial
} from './nearHeadMaterial';
import { createNearHeadTemplate } from './nearHeadGeometry';
import { createNearHeadCapsTemplate } from './nearHeadCapsGeometry';
import { createNearHeadDandelionTemplate } from './nearHeadDandelionGeometry';
import { createNearHeadYarrowTemplate } from './nearHeadYarrowGeometry';
import { createNearHeadYarrowMaterial } from './nearHeadYarrowMaterial';
import { createNearHeadPoppyMaterial } from './nearHeadPoppyMaterial';
import { createNearHeadPoppyTemplate } from './nearHeadPoppyGeometry';
import { NEAR_HEAD_POPPY_V1 } from '../../config/forbNearHeadPoppy';
import { touchNearHeadInstances, type NearHeadInstances } from './nearHeadInstances';
import type { ForbSystem } from './forbSystem';
import {
  createCapsTsl, createDandelionTsl, createDaisyTsl, createPoppyTsl, createYarrowTsl
} from './nearHeadMaterialsTsl';
import { packHeadGeometry } from './nearHeadGeometryTsl';
import type { HeadTslMaterial } from './nearHeadTslCommon';

/** the packed species id of the oxeye daisy (forbSystem packs floor(aSeed)). */
const DAISY = 1;
/** the packed species id of the dandelion (config/forbs.ts: 0 dandelion) */
const DANDELION = 0;
/** the packed species id of the yarrow (config/forbs.ts: 2 yarrow) */
const YARROW = 2;
/** the packed species id of the poppy (docs/G13_HABITAT.md 7); the forb field places
 * no species 3 yet, so this draw is empty in the shipped world until the drifts land */
const POPPY = 3;

export class NearHeadSystem implements System {
  readonly name = 'forbHeadNear';
  private readonly cfg = NEAR_HEAD_V1;
  readonly group = new THREE.Group(); // public: render/veg/vegShadowCast.ts registers it as a caster
  private readonly mat: THREE.ShaderMaterial;
  private readonly tpl = createNearHeadTemplate();
  private readonly mesh: THREE.Mesh;
  private readonly capsMat: THREE.ShaderMaterial;
  private readonly capsTpl = createNearHeadCapsTemplate();
  private readonly capsMesh: THREE.Mesh;
  /* the dandelion's pompom: the same picker, its own template, paint and band */
  private readonly dandCfg = NEAR_HEAD_DANDELION_V1;
  private readonly dandMat: THREE.ShaderMaterial;
  private readonly dandTpl = createNearHeadDandelionTemplate();
  private readonly dandMesh: THREE.Mesh;
  /* the yarrow's cluster of floret cards (round 1): same picker, own template */
  private readonly yarMat: THREE.ShaderMaterial;
  private readonly yarTpl = createNearHeadYarrowTemplate();
  private readonly yarMesh: THREE.Mesh;
  /* the poppy's bowl of four petals (A1): same picker, own template and paint */
  private readonly poppyMat: THREE.ShaderMaterial;
  private readonly poppyTpl = createNearHeadPoppyTemplate();
  private readonly poppyMesh: THREE.Mesh;
  /** instances drawn in the last frame (the tris gate reads it) */
  private drawnCount = 0;
  /** WebGPU materials need their uniform nodes refed after the system writes. */
  private readonly tsl: HeadTslMaterial[] = [];
  /** WebGPU builds a material on its first draw (1.5 s for the yarrow on the 3060, a
   * freeze when the first one came near mid-walk, 12-30). So every mesh stays in the
   * draw list until it was drawn once, which is the first frames behind the loading
   * screen; with 0 instances three builds the pipeline and draws nothing. */
  private readonly unbuilt = new Set<THREE.Object3D>();

  constructor(
    scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly params: Params,
    private readonly config: Config,
    private readonly forb: ForbSystem,
    backend: 'webgl' | 'webgpu' = 'webgl'
  ) {
    const U = forb.uniforms as unknown as Record<string, THREE.IUniform>;
    const head = (m: HeadTslMaterial | null, glsl: THREE.ShaderMaterial): THREE.ShaderMaterial => {
      if (!m) return glsl;
      this.tsl.push(m);
      return m.material;
    };
    this.mat = head(backend === 'webgpu' ? createDaisyTsl(U) : null,
      createNearHeadMaterial(forb.uniforms as unknown as Record<string, THREE.IUniform>));
    this.mat.uniforms.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
    this.mesh = new THREE.Mesh(this.tpl.bgeo, this.mat);
    this.mesh.name = 'forb_head_near';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.capsMat = head(backend === 'webgpu' ? createCapsTsl(U) : null,
      createNearHeadCapsMaterial(forb.uniforms as unknown as Record<string, THREE.IUniform>));
    this.capsMat.uniforms.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
    this.capsMesh = new THREE.Mesh(this.capsTpl.bgeo, this.capsMat);
    this.capsMesh.name = 'forb_head_caps';
    this.capsMesh.frustumCulled = false;
    this.capsMesh.visible = false;
    this.dandMat = head(backend === 'webgpu' ? createDandelionTsl(U) : null,
      createNearHeadDandelionMaterial(forb.uniforms as unknown as Record<string, THREE.IUniform>));
    this.dandMat.uniforms.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
    this.dandMesh = new THREE.Mesh(this.dandTpl.bgeo, this.dandMat);
    this.dandMesh.name = 'forb_head_dandelion';
    this.dandMesh.frustumCulled = false;
    this.dandMesh.visible = false;
    this.group.name = 'forbHeadNear';
    this.group.add(this.mesh);
    this.group.add(this.capsMesh);
    this.yarMat = head(backend === 'webgpu' ? createYarrowTsl(U) : null,
      createNearHeadYarrowMaterial(forb.uniforms as unknown as Record<string, THREE.IUniform>));
    this.yarMat.uniforms.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
    this.yarMesh = new THREE.Mesh(this.yarTpl.bgeo, this.yarMat);
    this.yarMesh.name = 'forb_head_yarrow';
    this.yarMesh.frustumCulled = false;
    this.yarMesh.visible = false;
    this.poppyMat = head(backend === 'webgpu' ? createPoppyTsl(U) : null,
      createNearHeadPoppyMaterial(forb.uniforms as unknown as Record<string, THREE.IUniform>));
    this.poppyMat.uniforms.uMinY!.value = WATER_V1.seaLevelM + WATER_V1.shore.vegFootM;
    this.poppyMesh = new THREE.Mesh(this.poppyTpl.bgeo, this.poppyMat);
    this.poppyMesh.name = 'forb_head_poppy';
    this.poppyMesh.frustumCulled = false;
    this.poppyMesh.visible = false;
    this.group.add(this.dandMesh);
    this.group.add(this.yarMesh);
    this.group.add(this.poppyMesh);
    if (backend === 'webgpu') {
      // WebGPU caps a pipeline at 8 vertex buffers; these templates carry up to
      // 13. Interleaving keeps every attribute name (and the CPU writer) intact.
      for (const t of [this.tpl, this.capsTpl, this.dandTpl, this.yarTpl, this.poppyTpl])
        packHeadGeometry(t.bgeo);
      for (const m of [this.mesh, this.capsMesh, this.dandMesh, this.yarMesh, this.poppyMesh]) {
        this.unbuilt.add(m);
        m.onBeforeRender = () => { this.unbuilt.delete(m); };
      }
    }
    hideFromSeaPass(this.group);
    scene.add(this.group);
  }

  /** instances drawn in the last frame */
  get drawn(): number {
    return this.drawnCount;
  }

  /** the hand-off: the forb card keeps drawing the head while this mesh is faded out,
   * so every near material carries the same AGL gate and the two drawings of one
   * plant cannot disagree about who owns the head. */
  private arm(fade: number): void {
    const arms = this.config.nearHead;
    // A species switched off by ?nhd / ?nhn / ?nhy is UNARMED, not dimmed: its
    // mesh draws nothing AND its card keeps every pixel, so exactly one species
    // changes between the two plates of an A/B.
    const daisy = arms.daisy ? fade : 0;
    const dand = arms.dandelion ? fade : 0;
    const yarrow = arms.yarrow ? fade : 0;
    const poppy = arms.poppy ? fade : 0;
    this.mat.uniforms.uActive!.value = daisy;
    this.capsMat.uniforms.uActive!.value = dand;
    this.dandMat.uniforms.uActive!.value = dand;
    this.yarMat.uniforms.uActive!.value = yarrow;
    this.poppyMat.uniforms.uActive!.value = poppy;
    this.mat.uniforms.uDbgHead!.value = this.config.nearHead.dbg ? 1 : 0;
    this.dandMat.uniforms.uDbgHead!.value = this.config.nearHead.dbg ? 1 : 0;
    const handoff = this.forb.uniforms.uNearHead?.value as THREE.Vector3 | undefined;
    if (handoff) handoff.set(daisy, this.cfg.fadeFromM, this.cfg.fadeToM);
    const dandHandoff = this.forb.uniforms.uNearDand?.value as THREE.Vector3 | undefined;
    if (dandHandoff) dandHandoff.set(dand, this.dandCfg.fadeFromM, this.dandCfg.fadeToM);
    const yarHandoff = this.forb.uniforms.uNearYarrow?.value as THREE.Vector3 | undefined;
    if (yarHandoff)
      yarHandoff.set(yarrow, NEAR_HEAD_YARROW_V1.fadeFromM, NEAR_HEAD_YARROW_V1.fadeToM);
    const poppyHandoff = this.forb.uniforms.uNearPoppy?.value as THREE.Vector3 | undefined;
    if (poppyHandoff)
      poppyHandoff.set(poppy, NEAR_HEAD_POPPY_V1.fadeFromM, NEAR_HEAD_POPPY_V1.fadeToM);
  }

  /* Every near mesh reads the same forb buffers; they differ only in which
   * species they pick and how far out (the caps fade over their own wider
   * band, so a head keeps its caps while the head itself shrinks away). */
  private fill(fade: number): void {
    const inst = this.forb.instances;
    const cam = this.camera.position;
    const headQuads = FORBS_V1.geometry.headQuads;
    const n = fillHeadInstances(this.tpl, inst, cam, this.cfg.radiusM, headQuads);
    const caps = fillHeadInstances(
      this.capsTpl,
      inst,
      cam,
      this.cfg.domeBulletFadeM,
      headQuads
    );
    const dand = fillHeadInstances(
      this.dandTpl,
      inst,
      cam,
      this.dandCfg.radiusM,
      headQuads,
      DANDELION
    );
    const yar = fillHeadInstances(
      this.yarTpl,
      inst,
      cam,
      NEAR_HEAD_YARROW_V1.radiusM,
      headQuads,
      YARROW
    );
    const poppy = fillHeadInstances(
      this.poppyTpl,
      inst,
      cam,
      NEAR_HEAD_POPPY_V1.radiusM,
      headQuads,
      POPPY
    );
    this.tpl.bgeo.instanceCount = n;
    this.capsTpl.bgeo.instanceCount = caps;
    this.dandTpl.bgeo.instanceCount = dand;
    this.yarTpl.bgeo.instanceCount = yar;
    this.poppyTpl.bgeo.instanceCount = poppy;
    touchNearHeadInstances(this.tpl.bgeo);
    touchNearHeadInstances(this.capsTpl.bgeo);
    touchNearHeadInstances(this.dandTpl.bgeo);
    touchNearHeadInstances(this.yarTpl.bgeo);
    touchNearHeadInstances(this.poppyTpl.bgeo);
    const arms = this.config.nearHead;
    // heads = the near HEAD instances actually drawn, per species, so an A/B can
    // be checked against it: ?nhy=0 must drop this number by exactly the yarrow
    // count and nothing else. (It used to report the daisy draw alone.)
    this.params.forb.heads =
      (arms.daisy ? n : 0) + (arms.dandelion ? dand : 0) + (arms.yarrow ? yar : 0) + (arms.poppy ? poppy : 0);
    this.drawnCount = n;
    this.mesh.visible = n > 0 && fade > 0.001;
    this.capsMesh.visible = caps > 0 && fade > 0.001;
    this.dandMesh.visible = dand > 0 && fade > 0.001;
    this.yarMesh.visible = yar > 0 && fade > 0.001;
    this.poppyMesh.visible = poppy > 0 && fade > 0.001;
    for (const m of this.unbuilt) m.visible = true;
  }

  update(): void {
    if (!this.config.nearHead.enabled) {
      this.mat.uniforms.uActive!.value = 0;
      this.capsMat.uniforms.uActive!.value = 0;
      this.dandMat.uniforms.uActive!.value = 0;
      this.yarMat.uniforms.uActive!.value = 0;
      this.poppyMat.uniforms.uActive!.value = 0;
      this.mesh.visible = false;
      this.capsMesh.visible = false;
      this.dandMesh.visible = false;
      this.yarMesh.visible = false;
      this.drawnCount = 0;
      this.params.forb.heads = 0;
      return;
    }
    // the forb field's own AGL gate: a camera above the walking height hides
    // the flowers, and the card must then KEEP its head.
    this.arm(this.forb.flowerFade);
    this.fill(this.forb.flowerFade);
    for (const m of this.tsl) m.sync();
  }

  dispose(): void {
    this.tpl.bgeo.dispose();
    this.mat.dispose();
    this.capsTpl.bgeo.dispose();
    this.capsMat.dispose();
    this.dandTpl.bgeo.dispose();
    this.dandMat.dispose();
    this.yarTpl.bgeo.dispose();
    this.yarMat.dispose();
  }
}

/** Copy every STEM of one species within `radiusM` of the camera out of the forb
 * buffers into `d`, in the forb buffers' own order (nearest cells first), one
 * instance per stem, and return how many were written. Every near mesh calls
 * this, so a head, its caps and a pompom never disagree on the plants. */
function fillHeadInstances(
  d: NearHeadInstances,
  inst: ForbSystem['instances'],
  cam: THREE.Vector3,
  radiusM: number,
  headQuads: number,
  species: number = DAISY
): number {
  const r2 = radiusM * radiusM;
  const max = d.iXZ.length / 2;
  let n = 0;
  for (let i = 0; i < inst.drawn && n < max; i++) {
    if (Math.floor(inst.seed[i]!) !== species) continue;
    const x = inst.xz[i * 2]!;
    const z = inst.xz[i * 2 + 1]!;
    const dx = x - cam.x;
    const dz = z - cam.z;
    if (dx * dx + dz * dz > r2) continue;
    const stems = Math.max(0, Math.round(inst.base[i * 4 + 3]!));
    for (let k = 0; k < stems && n < max; k++) {
      d.iXZ[n * 2] = x;
      d.iXZ[n * 2 + 1] = z;
      d.iBase[n * 4] = inst.base[i * 4]!;
      d.iBase[n * 4 + 1] = inst.base[i * 4 + 1]!;
      d.iBase[n * 4 + 2] = inst.base[i * 4 + 2]!;
      d.iBase[n * 4 + 3] = inst.base[i * 4 + 3]!;
      d.iSize[n * 4] = inst.size[i * 4]!;
      d.iSize[n * 4 + 1] = inst.size[i * 4 + 1]!;
      d.iSize[n * 4 + 2] = inst.size[i * 4 + 2]!;
      d.iSize[n * 4 + 3] = inst.size[i * 4 + 3]!;
      d.iNrm[n * 2] = inst.nrm[i * 2]!;
      d.iNrm[n * 2 + 1] = inst.nrm[i * 2 + 1]!;
      d.iSeed[n] = inst.seed[i]!;
      d.iIdx[n] = k * headQuads;
      n++;
    }
  }
  return n;
}

export function createNearHeadSystem(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  params: Params,
  config: Config,
  forb: ForbSystem,
  backend: 'webgl' | 'webgpu' = 'webgl'
): NearHeadSystem {
  return new NearHeadSystem(scene, camera, params, config, forb, backend);
}
