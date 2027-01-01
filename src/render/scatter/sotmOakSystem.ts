/* sotmOakSystem.ts (OAK3-G1-hero, USER 11-17 "you put into game now") - plant the lab's SOTM oak,
 * the exact tree the user reviewed at /oaklab (SOTM wood + L7a volume leaf LOD + the USER leaf
 * shapes: lobed / rounded / blade), in the game at the hero slot (config/hero.ts HERO_V1.tree).
 *
 * Switch: `?oak=sotm` anywhere; ON by default only in the /preview build (BASE_URL '/preview/'),
 * `?oak=0` turns it off there. /play (live) never builds it unless asked on its URL.
 *
 * Why the lab stage modules: the user judged THIS tree in the lab; re-implementing it for the game
 * would give a different tree. They are imported dynamically, so the shipped chunk does not grow
 * and nothing loads unless the switch is on. Follow-up (not done here): move stageOakSC /
 * sotmLeafLod out of src/lab into render/veg once the in-game look is accepted.
 *
 * Inputs: SystemDeps. Outputs: the wood draw + the leaf draws (volume blade + near lobed/rounded
 * chunk meshes), two shadow casters (wood, every-4th-leaf), one boot log line.
 * Invariants: yaw 0 (the leaf LOD's CPU distances are measured from `origin` without rotation);
 * uTreeScale = 12/25 exactly like the lab's live mode (max build, medium oak); the material bag
 * is the lab's (createHeroMaterials + OAK_LAB_V1), lit by the GAME's light uniforms.
 * How to change safely: tree shape/look lives in the lab rows (config/oakLab.ts, trees/profile.ts);
 * this file only wires them into the game. */
import * as THREE from 'three';
import { rewindWood } from './rewindWood';
import type { System } from '../../app/systems';
import type { SystemDeps } from '../../app/systemDeps';
import { HERO_V1 } from '../../config/hero';
import { OAK_MIX, OAK_VARIANT, OAK_BUILD_M } from '../../world/scatter/oakMix';
import type { VariantRow } from '../../catalog/props/variants';
import { realMode } from '../../config/worldPoc';
import { urlParam, urlParams } from '../../core/urlQuery';
import { publishHero } from '../shared/heroRegistry';
import { SCATTER_V1 } from '../../config/scatter';
import { REAL_V1, shadowPassesOn } from '../../config/realism';
import { createHeightField } from '../../world/height/createField';
import { WATER_V1 } from '../../config/water';
import { registerCaster, depthMaterialFor, ALL_CASCADES } from '../shadow/shadowCasters';
import { vegCastKilled } from './vegKindShadowCast';
import { resolveGlsl } from '../shared/glslIncludes';
import { createVegGroundRig } from './vegGroundRig';
import { treeShared, syncTreeLook } from './treeMaterial';
import { hideFromSeaPass } from '../shared/seaPassHidden';
import * as forest from './oakForest';
import { buildWindAxes } from '../shared/windAxes';
import { poseStubUniforms } from '../shared/windPoseStub';
import { buildForestLod, makeOwnedStandMaterials } from '../shared/forestLod';
import { extendPoolData, finishStandSetup, joinFieldPool, logStandMem, meshBudget, prepStandMeshes, primaryStandMats, shareStandMats,
  standCut, syncFarKeep, syncFieldCull } from './standFarSetup';
import { WindPoseService } from '../shared/windPose';
import { loadTreeData } from '../shared/treeCache';
import { buildTreeData } from '../shared/buildData';
import type { TreeData } from '../shared/buildData';
import { U } from '../shared/uniforms';
import shadowDepthSrc from '../../shaders/shadowDepth.frag.glsl?raw';
import { createDissolveFactory, treeDepthFor } from './heroMaterialTsl';
import { syncStandVariants } from '../shared/nodeMaterialTsl';
import { applyTreeHeightBarkDensity } from './treeBarkUniforms'; import { packVertexBuffers } from './packVertexBuffers';
import { isolateTree } from '../../lab/poc/isolateReview';
import { packBboxCentre } from '../../lab/poc/impostorReview';
import { mountRungReview } from './sotmRungReview';

export { oakLabOn, sotmOakOn } from './sotmOakSwitch';
import { oakLabOn, labOneTree } from './sotmOakSwitch';

const MAX_H = OAK_BUILD_M; // K0: the species' build height (catalog rows)

class SotmOakSystem implements System {
  get name(): string { return this.v === OAK_VARIANT ? 'sotmOak' : `sotmOak:${this.v.id}`; }
  readonly ready: Promise<void>; readonly late = true;
  private readonly treeU = treeShared(SCATTER_V1.treeMarkAlbedo);
  // accDt/frameSerial/tickSerial: once-per-rendered-frame tick dedupe (per-step
  // update multiplied 2-3x by catch-up steps; render() counts the frames).
  private tick: ((cam: THREE.Vector3, dt: number) => void) | null = null; private accDt = 0; private frameSerial = 0; private tickSerial = -1;
  private standLod: import('../shared/forestLod').StandLod | null = null;
  private farImp: THREE.Mesh | null = null; // HAB H1: the stand's one L4 impostor draw
  private ptParams: URLSearchParams | null = null; private planting: Promise<void> = Promise.resolve();
  private wg = false; // the backend that ACTUALLY boots, not the one ?gpu asked for
  private windPose: WindPoseService | null = null;
  private readonly owned: Array<{ dispose(): void }> = [];
  /** `v`: this system's catalog row. The primary (OAK_VARIANT) carries hero, stand, far and field;
   *  K4: every other planted row only grows its tree for a pool-only stand (no hero drawn). */
  constructor(private readonly deps: SystemDeps, private readonly v: VariantRow = OAK_VARIANT) {
    this.ready = this.build().catch((e: unknown) => { console.error('[sotmOak] build failed', e); });
  }

  private async build(): Promise<void> {
    const { scene, renderer, config, dem, camera } = this.deps;
    const [{ loadHeroAssets }, hs, labCfg, prof, pheno, scLines, leaves, leafTex] = await Promise.all([
      import('./heroAssets'), import('./heroSystem'), import('../../config/oakLab'),
      import('../../config/trees/profile'), import('../../config/trees/phenology'),
      import('../../lab/tree/scLines'), import('../../lab/tree/sotmLeaves'),
      import('../veg/oakLeafTexture')
    ]);
    // WebGPU can fall back to WebGL; a TSL material then crashes WebGL's acquireProgram.
    this.wg = (renderer as unknown as { isWebGPURenderer?: boolean }).isWebGPURenderer === true; const t0 = performance.now();
    const wp = urlParams();
    // PT.5: PT oaks default on WebGPU (?oakSrc=sc = old path; WebGL stays SC)
    if (this.wg && wp.get('oakSrc') !== 'sc') { if (this.v === OAK_VARIANT) await (this.planting = this.buildPtStand(wp)); return; }
    // OAK4-B: the GAME builds at the tree's REAL height (density 1), in a worker, cached in IDB.
    // Lab v2 keeps the max (25 m) density-2 build for its live size slider; `?real=1` forces the
    // real-size path inside the lab so the two 12 m builds can be judged side by side.
    const realBuild = !oakLabOn() || wp.get('real') === '1';
    const profile = prof.profileFromQuery(wp); profile.heightM = this.v.heightM; profile.leafDensity = this.v.leafDensity;
    if (wp.has('oakseed')) profile.seed = Math.max(1, Number(wp.get('oakseed')) || 1);
    const buildProfile = realBuild ? profile : { ...profile, leafDensity: prof.OAK_MAX_DENSITY, heightM: MAX_H };
    const row = prof.growTree(buildProfile);
    // kick the worker/cache off NOW (parallel with asset + material setup) to minimise cold time
    const dataP = realBuild ? loadTreeData(buildProfile, profile.seed) : null;
    const sp = prof.speciesRow(profile), ph = pheno.phenologyAt(sp.phenology, profile.doy);
    // OAK4-D lab A/B: `?leafSamples=96` restores the old near-tier outline for the
    // 96-vs-48 GPU/shot plates without a rebuild. Default (absent) = the tuned row (48).
    const lsQ = urlParams().get('leafSamples');
    const blade: import('../../config/oakLab').OakLeaf3d = lsQ
      ? { ...sp.blade, samples: Math.max(2, Math.round(Number(lsQ) || sp.blade.samples)) }
      : sp.blade;
    const assets = await loadHeroAssets(renderer, labCfg.OAK_LAB_SHAPE); this.owned.push(assets);

    // --- materials: the lab's bag (main.ts), lit by the game's U ------------------------------
    const { treeMat, leafMat, sMats, heroMat, u, scaleU, density: standDensity } = this.setupMaterials(hs, assets, labCfg, blade, profile, prof, ph, leafTex);
    let prebuilt: TreeData | undefined;
    if (dataP) {
      const loaded = await dataP; prebuilt = loaded.data;
      // real-size build: no max-build scaling / density compaction (T9) is needed any more.
      scaleU.value = 1; u.uDensity!.value = 1;
      console.info(`[sotmOak] data ${loaded.source.toUpperCase()}: ${loaded.ms.toFixed(0)} ms, ` +
        `${prebuilt.leafCount} leaves, ${prebuilt.sc.count} nodes, ${prebuilt.meta.heightM.toFixed(1)} m`);
    }

    // --- placement at the hero slot (yaw 0: see the invariants) --------------------------------
    const H = assets.treeHeightM, sink = SCATTER_V1.tree.sinkFrac * H; const { x, z } = HERO_V1.tree;
    const cuts = new Float32Array(3);
    createHeightField(config.seed, dem?.map ?? null).cutsAt(x, z, cuts, 0);
    const data = new Float32Array(hs.I.STRIDE); hs.writeProp(data, 0, x, z, cuts, sink, 0, 1);
    const treeGeo = hs.instanceGeo(assets.treeGeo, ['aPart', 'aHeight', 'aBark', 'aDepth', 'aRank', 'aLeafC'], data, 'sotm_tree');

    // --- the tree: SOTM wood + leaves, through the SAME lab stages ------------------------------
    const q = new URLSearchParams(`sc=mesh&gen=sotm&seed=${profile.seed}&density=1`);
    const sc = await scLines.stageOakSC(scene, q, sink, treeMat, treeGeo, renderer, row, prebuilt);
    if (!sc.mesh || !sc.leafGeo || !sc.leaf) throw new Error('stageOakSC built no SOTM mesh');
    sc.mesh.frustumCulled = false; if (sc.barkIndex) sc.mesh.geometry.setIndex(sc.barkIndex);
    if (this.wg) rewindWood([sc.barkIndex, ...(sc.woodIndices ?? [])]); u.uLeaf3d!.value.set(1, blade.fadeStart, blade.fadeEnd, blade.backGain);
    // K4: another size only feeds its source geometry to the medium's stand/pool code - no hero
    // leaf LOD, wind or lab (building those per size took the tab to 10 GB).
    if (this.v !== OAK_VARIANT) { sc.mesh.visible = false; this.tick = (): void => {};
      return this.plantForest(sc.leafGeo, treeMat, x, z, sink, hs.instanceGeo, sc.leaf.items, blade,
        sc.woodIndices ?? [], sMats, heroMat, () => 1, standDensity); }

    // OAK4-C: hierarchical wind. Build the axis table from the SAME grown node arrays the
    // mesh used, create the shared pose service, and arm WIND_POSE on both colour materials.
    // Lab v2 A/B: `wind=0` off; `windstrength=N` scales the pose (0 = identical to wind off);
    // `windspeed=N` overrides the game's mean wind for the 4/12 m/s strips.
    let nodeAxis: Int32Array | undefined;
    if (sc.sc && wp.get('wind') !== '0' && !this.wg) {
      const axes = prebuilt ? prebuilt.wind : buildWindAxes(sc.sc);
      const pose = new WindPoseService(renderer, axes); this.windPose = pose;
      this.owned.push(pose); const tex = pose.textures();
      nodeAxis = axes.nodeAxis;
      // T1/T2: no new attribute slot (both programs are at the 16-cap) and Int32 vnode cannot
      // back a float shader input. Bark's aRank is all-zero/unused (aPart=0), so carry the node
      // id there; the shader decodes it under WIND_POSE. Gates read the original Int32 vnode.
      const wgeo = sc.mesh.geometry;
      const vn = wgeo.getAttribute('vnode') as THREE.BufferAttribute | undefined;
      const ar = wgeo.getAttribute('aRank') as THREE.BufferAttribute | undefined;
      if (vn && ar) { (ar.array as Float32Array).set(vn.array as Int32Array); ar.needsUpdate = true; }
      for (const m of [treeMat, leafMat]) m.defines = { ...m.defines, WIND_POSE: '' };
      // Mutate VALUES, never the IUniform objects: stand materials cloned the bag earlier.
      u.uPoseQ!.value = tex.q; u.uPoseT!.value = tex.t; u.uNodeAxis!.value = tex.nodeAxis;
      u.uPoseCopies!.value = tex.copies; u.uPoseRows!.value = tex.rowsPerCopy;
      // The pose made the trunk shake violently, so default OFF; the URL override is lab A/B.
      u.uTreeWind!.value = Number(wp.get('windstrength') ?? 0);
      console.info(`[sotmOak] wind: ${axes.count} axes, ${tex.copies} phase copies, 1 pose pass`);
    }
    // OAK4-H: the governor drives the pixel-rule bands through this supplier. `?gov=N` forces a
    // scale for same-session A/B (the live governor would otherwise react to the very fps we
    // are measuring); without the param the governor's own value is used.
    const govOverride = Number(wp.get('gov')), govScale = (): number => Number.isFinite(govOverride) && govOverride > 0 ? govOverride : 1;
    // R10: neither the hero leaf LOD nor the stand follows the per-frame governor (measured
    // 11-27: one fps dip took s 1 -> 0.25 in ~1 s and re-levelled trees with the camera still).
    const lod = leaves.sotmLeafLod({ q, scene, mat: leafMat, src: sc.leafGeo, treeGeo, items: sc.leaf.items,
      sinkY: sink, normalBend: sc.leaf.normalBend, depth: new THREE.MeshDepthMaterial(), blade,
      sizeScale: () => scaleU.value, camera, screenH: () => renderer.domElement.height,
      origin: [x, cuts[0]!, z], nodeAxis, govScale }); lod.setDensity(u.uDensity!.value as number);
    // L2f, as the lab does at startup (main.ts): compact the chunk meshes to the LIVE density once,
    // so the ~78 % of the max build the density cull hides never pays vertex work.
    // The lab's max build scales down to 12 m and hides the extra fill years (T9). A real-size
    // game build has no extra years: birth = 1, no compaction, uTreeScale = 1.
    const birthAt = (hM: number): number => (row.years + prof.oakFillYears(hM)) / (row.years + prof.oakFillYears(MAX_H));
    const birth = prebuilt ? 1 : birthAt(this.v.heightM); lod.setBirth(birth); u.uBirth!.value = birth;
    // Sway: leaves must bend for THIS tree's height like its wood (aHeight = the build height),
    // not the ez-tree's 14 m - with it the 12 m crown's leaves bent ~3x their branches.
    const woodH = sc.mesh.geometry.getAttribute('aHeight') as THREE.BufferAttribute | undefined;
    if (woodH) u.uLeafHeight!.value = (woodH.array as Float32Array)[0]!;
    if (this.wg) packVertexBuffers([sc.mesh, ...lod.meshes()]); // one vertex + one instance buffer
    // HQ5: arm the hero's casters on BOTH backends. WebGPU uses the generated
    // SHADOW_PASS depth twin (treeDepthFor), WebGL the cached GLSL depth material.
    this.armCasters(sc.mesh, treeMat, lod.meshes(), leafMat);
    // The sea's two offscreen passes redraw the whole scene (seaPassHidden.ts: they are
    // geometry-bound). A million-leaf tree in them tripled its cost (measured 3.8 fps near), and
    // the slot is uphill, out of the mirror - so every draw of this tree stays out of both.
    for (const m of [sc.mesh, ...lod.meshes()]) { hideFromSeaPass(m, 'subTexel'); if (labOneTree()) m.layers.disableAll(); }
    await this.plantForest(sc.leafGeo, treeMat, x, z, sink, hs.instanceGeo, sc.leaf?.items ?? [],
      // R10: the stand never follows the per-frame governor (measured 11-27: one fps dip took
      // s 1 -> 0.25 in ~1 s and faded near crowns to sparse levels with the camera still; fps was
      // 26 at both s). `?gov=N` still pins it for A/B.
      blade, sc.woodIndices ?? [], sMats, heroMat, govScale, standDensity);
    // R6a: the R6b bake tool. Off unless ?exportmtree=1|stamped; the normal game page never
    // imports this module (no bytes, no pixels, no per-frame work).
    void import('./exportForestMtree').then((m) =>
      m.publishForestMtree(sc.mesh!.geometry, sc.leaf?.items ?? [], blade, sc.barkIndex))
      .catch((e: unknown) => console.error('[sotmOak] mtree export FAILED', String(e)));
    const wood = sc.woodIndices ?? [], mesh = sc.mesh, focusY = this.v.heightM * 0.55;
    // OAK4 Step E3 A/B: hide the per-leaf-instanced hero so ONLY the merged per-tree draw
    // (the forest mesh, ?forest=1) remains. Same leaves, same camera - prices §2.3 directly.
    const mq = urlParams(), mergedOnly = mq.get('mergedOnly') === '1' || mq.has('fwDiamond');
    if (mergedOnly) { lod.setAllVisible(false); if (mq.has('fwDiamond')) mesh.visible = false; } // diamond: stand only
    this.tick = (cam, dt): void => {
      const d = Math.hypot(cam.x - x, cam.y - (cuts[0]! + focusY), cam.z - z);
      if (wood.length) {
        const idx = wood[Math.min(d > 150 ? 2 : d > 60 ? 1 : 0, wood.length - 1)]!;
        if (mesh.geometry.getIndex() !== idx) mesh.geometry.setIndex(idx);
      }
      if (mergedOnly) return;
      lod.setDt(dt); lod.apply(cam, [x, cuts[0]! + focusY, z]); lod.setCasterStride(d > 60 ? 4 : 1);
    };
    // OAK4-F POC: ?oakimp=1 replaces the real oak with a depth-marched impostor. Lab-only, off
    // by default. The bake photographs the REAL meshes from 8 azimuths (colour + depth buffer),
    // so the paired ?oakimp=0/1 plates judge the user's "no noticeable change" gate directly.
    if (urlParams().get('oakimp') === '1') {
      const { createOakImpostor } = await import('../../lab/oakImpostor');
      this.tick(camera.position, 0); // settle the leaf LOD / wind uniforms to THIS camera first
      const imp = createOakImpostor({ renderer, meshes: [sc.mesh, ...lod.meshes()],
        center: new THREE.Vector3(x, cuts[0]! + focusY, z), radius: this.v.heightM * 0.62,
        views: 8, cellPx: 512, camera });
      imp.bake();
      (imp.mesh.material as THREE.ShaderMaterial).uniforms.uLight!.value.copy(U.uSunDir.value);
      (imp.mesh.material as THREE.ShaderMaterial).uniforms.uDebug!.value =
        Number(urlParams().get('impdbg') ?? 1);
      this.deps.scene.add(imp.mesh); hideFromSeaPass(imp.mesh, 'subTexel');
      for (const m of [sc.mesh, ...lod.meshes()]) m.visible = false;
      const realTick = this.tick; this.tick = (_cam, _dt): void => { imp.update(camera); }; void realTick;
      this.owned.push(imp);
      console.info(`[sotmOak] impostor POC: 8-view bake, proxy ${(this.v.heightM * 1.24).toFixed(1)} m box`);
    }
    // OAK4-F (faithful): ?oakf1=1 bakes unlit albedo + coverage mips of OUR real tree and draws a
    // far card with shader relight. Additive lab arm only — near geometry + hierarchical wind are
    // untouched, so the near tree still has independent leaf/twig sway. Off by default.
    if (urlParams().get('oakf1') === '1') {
      const [{ createF1Impostor }, { bakeMergedLeaves }] = await Promise.all([
        import('../../lab/oakImpostorF1'), import('../veg/mergedLeaves')]);
      const fq = urlParams();
      const leafGeo = bakeMergedLeaves(sc.leaf.items, blade, 1); const bark = u.uLeafBark!.value as THREE.Vector3;
      const gain = (fq.get('f1gain') ?? '1,1,1').split(',').map(Number);
      const imp = createF1Impostor({
        renderer, geometries: [sc.mesh.geometry, leafGeo],
        leafTex: u.uLeaf3dTex!.value as THREE.Texture,
        leafColor: u.uLeaf3dColor!.value as THREE.Color,
        barkColor: new THREE.Color(bark.x, bark.y, bark.z),
        center: new THREE.Vector3(x, cuts[0]! + focusY, z), radius: this.v.heightM * 0.62, camera,
        scale: scaleU.value
      });
      imp.bake(); const dm = imp.mesh.material as THREE.ShaderMaterial; dm.uniforms.uLight!.value.copy(U.uSunDir.value);
      dm.uniforms.uGain!.value.set(gain[0] ?? 1, gain[1] ?? 1, gain[2] ?? 1);
      this.deps.scene.add(imp.mesh); hideFromSeaPass(imp.mesh, 'subTexel');
      for (const m of [sc.mesh, ...lod.meshes()]) m.visible = false;
      this.tick = (_cam, _dt): void => { imp.update(camera); };
      this.owned.push(imp); console.info('[sotmOak] F1 impostor: 8x224 unlit bake + coverage mips, gain ' + gain.join(','));
    }
    // Real-mode LOD for the hero: mesh near, dithered cross-fade, baked impostor far.
    // R6: WebGPU publishes the hero ONLY in the ?heroLod=1 proof arm; default unchanged.
    const gpu = this.deps.config.gpu, hi = wp.get('heroImp'), hl = wp.get('heroLod');
    const heroImpArm = hi !== '0' && (gpu === 'webgl' || (gpu === 'webgpu' && hl === '1'));
    if (heroImpArm && realMode()) publishHero({ scene: this.deps.scene, camera, meshes: [mesh, ...lod.meshes()], centre: new THREE.Vector3(x, cuts[0]! + focusY, z), matrix: new THREE.Matrix4().makeTranslation(x, cuts[0]! - sink, z), heightM: this.v.heightM, getTick: () => this.tick, setTick: (fn) => { this.tick = fn; } });
    const pr = wp.get('packreview'); if (pr === 'pack' || pr === 'live') await this.mountPackReview(pr, { treeMat, leafMat, x, z, sink, groundY: cuts[0]!, grown: prebuilt ?? buildTreeData(profile, profile.seed), blade, sc, lod });
    if (oakLabOn()) await this.mountLab({ lod, u, scaleU, sp, pheno, prof, x, z, groundY: cuts[0]!, birthAt });
    console.info(`[sotmOak] SOTM oak ${this.v.id} ${this.v.heightM} m at ${x},${z} (ground ${cuts[0]!.toFixed(1)}): ${sc.leaf.items.length} leaves, built in ${(performance.now() - t0).toFixed(0)} ms`);
  }

  /** R1: the pack's source geometry with the SAME game materials as the live oak. `mode=pack`
   *  hides the live tree; `mode=live` keeps it. Same position/camera => a blind A/B plate pair. */
  private async mountPackReview(mode: 'pack' | 'live', o: {
    treeMat: THREE.ShaderMaterial; leafMat: THREE.ShaderMaterial;
    x: number; z: number; sink: number; groundY: number;
    grown: TreeData; blade: import('../../config/oakLab').OakLeaf3d;
    sc: { mesh?: THREE.Mesh };
    lod: { meshes(): THREE.Mesh[] };
  }): Promise<void> {
    const { buildPackReviewMeshes, openLeafLod } = await import('../../lab/poc/packGameReview');
    const liveLeaf = o.lod.meshes()[0]?.geometry;
    const barkAttr = o.sc.mesh?.geometry.getAttribute('aBark') as THREE.BufferAttribute | undefined;
    const bark = barkAttr
      ? new THREE.Color(barkAttr.getX(0), barkAttr.getY(0), barkAttr.getZ(0))
      : new THREE.Color(0.32, 0.26, 0.2);
    const r = buildPackReviewMeshes({ ...o, leaf: o.blade, bark, seed: this.deps.config.seed,
      dem: this.deps.dem?.map ?? null, liveLeafGeo: liveLeaf }, o.sc.mesh?.geometry);
    for (const m of [r.wood, ...r.leaves]) m.visible = mode === 'pack';
    this.deps.scene.add(r.wood, ...r.leaves); (window as unknown as { __PACKREVIEW?: unknown }).__PACKREVIEW = r;
    this.armCasters(r.wood, o.treeMat, r.leaves, o.leafMat);
    for (const m of [r.wood, ...r.leaves]) hideFromSeaPass(m, 'subTexel');
    this.owned.push(r);
    const q = urlParams();
    const rung = Number(q.get('imprung') ?? 0);
    if (mode === 'pack') {
      const realTick = this.tick;
      this.tick = (cam, dt): void => { realTick?.(cam, dt); openLeafLod(o.leafMat);
        if (o.sc.mesh) o.sc.mesh.visible = false; for (const m of o.lod.meshes()) m.visible = false;
        if (rung) for (const m of [r.wood, ...r.leaves]) m.visible = false; };
    }
    const rungMesh = rung >= 2 && rung <= 5 ? await mountRungReview({ rung: rung as 2 | 3 | 4 | 5, heightM: this.v.heightM,
      centre: packBboxCentre([r.wood, ...r.leaves], new THREE.Vector3(o.x, o.groundY - o.sink, o.z)),
      scene: this.deps.scene, camera: this.deps.camera, owned: this.owned,
      chainTick: (f) => { const t0 = this.tick; this.tick = (cam, dt): void => { t0?.(cam, dt); f(); }; } }) : null;
    if (q.get('isolate') === '1') isolateTree(this.deps.scene, rungMesh ? [rungMesh] : mode === 'pack' ? [r.wood, ...r.leaves] : [...(o.sc.mesh ? [o.sc.mesh] : []), ...o.lod.meshes()], (hide) => { const real = this.tick; this.tick = (cam, dt): void => { real?.(cam, dt); hide(); }; });
  }

  /** The lab's material bag, with the game's uniforms pinned (kept out of build() for the cap). */
  private setupMaterials(hs: typeof import('./heroSystem'), assets: import('./heroAssets').HeroAssets,
    labCfg: typeof import('../../config/oakLab'), blade: import('../../config/oakLab').OakLeaf3d,
    profile: { leafDensity: number }, prof: typeof import('../../config/trees/profile'),
    ph: { leafFrac: number; sizeFrac: number; turnFrac: number; green: readonly number[]; turned: readonly number[] },
    leafTex: typeof import('../veg/oakLeafTexture')) {
    const bushU = { ...createVegGroundRig(), uSway: { value: new THREE.Vector2(0, 0) },
      uDryMix: { value: SCATTER_V1.bushDryMix } };
    const [baseTreeMat] = hs.createHeroMaterials(assets, this.treeU, bushU, labCfg.OAK_LAB_V1);
    if (blade.singleFace) baseTreeMat.side = THREE.DoubleSide;
    const leafMat = baseTreeMat.clone();
    leafMat.defines = { ...baseTreeMat.defines, LEAF_INSTANCED: '', LOD_VOLUME: '' };
    leafMat.uniforms = baseTreeMat.uniforms; leafMat.side = THREE.DoubleSide;
    const u = baseTreeMat.uniforms;
    // Q0: WIND_POSE is generated on BOTH backends now. Bind identity pose uniforms before the
    // stand materials clone the bag, so the hero and every stand tree share the same IUniforms.
    Object.assign(u, poseStubUniforms());
    u.uLeafMean = { value: new THREE.Color(0.13, 0.27, 0.04) };
    u.uVolLambda = { value: 0 }; u.uVolBand = { value: new THREE.Vector2(0, 1) }; u.uVolKept = { value: 1 };
    u.uShapeBands = { value: new THREE.Vector4(1e9, 1e9, 1e9, 1e9) }; u.uShapeForce = { value: -1 };
    const density = applyTreeHeightBarkDensity(assets.treeGeo, u, profile.leafDensity, prof.OAK_MAX_DENSITY);
    u.uLeafWidth = { value: 1 }; const scaleU = { value: this.v.heightM / MAX_H };
    u.uTreeScale = scaleU; u.uBirth = { value: 1 };
    u.uLodMode = { value: 0 }; u.uLodWeights = { value: new THREE.Vector4(1, 0, 0, 0) };
    u.uLodFade = { value: new THREE.Vector4(1, 0.6, 1, 1) };
    u.uLodDissolve = { value: 0 };
    u.uPheno = { value: new THREE.Vector4(ph.leafFrac, ph.sizeFrac, ph.turnFrac, 0) };
    u.uPhenoGreen = { value: new THREE.Vector3(...ph.green) }; u.uPhenoTurn = { value: new THREE.Vector3(...ph.turned) };
    u.uLeaf3dTex!.value = leafTex.bakeOakLeafTexture(labCfg.OAK_LAB_LEAF_TEX);
    (u.uLeaf3dColor!.value as THREE.Color).setRGB(blade.color[0], blade.color[1], blade.color[2], THREE.SRGBColorSpace);
    (u.uHero!.value as THREE.Vector4).x = HERO_V1.bark.tile;
    // K4: a secondary size makes no stand materials (it borrows the primary's in plantForest).
    const mats = this.v === OAK_VARIANT
      ? makeOwnedStandMaterials(baseTreeMat, leafMat, this.v.heightM / MAX_H, density, this.wg, this.owned)
      : { treeMat: baseTreeMat, leafMat, standMats: [], heroMat: baseTreeMat };
    return { treeMat: mats.treeMat, leafMat: mats.leafMat, sMats: mats.standMats, heroMat: mats.heroMat, u, scaleU, density };
  }

  /** FW4: `?lab=fw` plants the lab stand (`fwN` overrides); ONE instanced draw today. */
  /** PT.3: plant the ProcThreeTree stand (primary variant only; veg/pt/ptStand.ts). */
  private async buildPtStand(wp: URLSearchParams): Promise<void> {
    this.ptParams = wp;
    const { plantPtStand } = await import('../../veg/pt/ptStand');
    const r = await plantPtStand({ scene: this.deps.scene, camera: this.deps.camera, renderer: this.deps.renderer,
      seed: this.deps.config.seed, dem: this.deps.dem ?? null, wp, wg: this.wg, owned: this.owned, buildM: MAX_H,
      hx: HERO_V1.tree.x, hz: HERO_V1.tree.z, heightM: this.v.heightM });
    if (!r) return;
    this.owned.push(r.stand);
    this.tick = r.tick;
    this.farImp = r.farImp; // PT.3: far impostor field mounted by plantPtStand (shim stand)
  }

  private async plantForest(src: THREE.BufferGeometry | undefined, mat: THREE.ShaderMaterial,
    hx: number, hz: number, sink: number, ig: (typeof import('./heroSystem'))['instanceGeo'],
    items: readonly import('../veg/tree/leaves').LeafInstance[], blade: import('../../config/oakLab').OakLeaf3d,
    woodLevels: readonly THREE.BufferAttribute[], sMats: readonly THREE.ShaderMaterial[], heroMat: THREE.ShaderMaterial,
    govScale: () => number, standDensity: number): Promise<void> {
    if (!src) return;
    // R2c: leaf anchors are MODEL space (the 25 m build); the tree is drawn at uTreeScale
    // = this.v.heightM/MAX_H. Read the SAME constant the material uses, never a literal.
    const crownR = forest.crownRadiusM(items) * (this.v.heightM / MAX_H); console.info(`[X10] crownR_world ${crownR.toFixed(3)} m`);
    const height = createHeightField(this.deps.config.seed, this.deps.dem?.map ?? null);
    const spec = forest.forestSpec(urlParams(), hx, hz, crownR,
      (x, z) => height.heightAt(x, z));
    if (!spec.enabled) return;
    const data = this.v === OAK_VARIANT ? forest.forestPlacement(spec, height, sink) : new Float32Array(0);
    const pl = extendPoolData(data, urlParam('field') === '1' ? meshBudget() : 0); // B1: budget = pool size
    // K4: every size draws through the PRIMARY's stand materials (one shader set, as medium);
    // only its geometry is its own. A second material set cross-talks on the shared TSL nodes.
    const own = this.v === OAK_VARIANT, sh = own ? { mat, sMats, heroMat,
      dissolveOf: createDissolveFactory(this.wg, this.owned, this.v.heightM / MAX_H, standDensity) } : await primaryStandMats;
    if (own) shareStandMats(sh);
    const stand = buildForestLod({ src, mat: sh.mat, data: pl.data, poolSize: pl.size, items, blade, seed: this.deps.config.seed,
      fovDeg: this.deps.camera.fov, screenH: this.deps.renderer.domElement.height, instanceGeo: ig, woodLevels,
      standMats: sh.sMats, heroMat: sh.heroMat, dissolveOf: sh.dissolveOf, scale: govScale,
      add: (m) => { this.deps.scene.add(m); this.owned.push({ dispose: () => { m.geometry.dispose(); } }); hideFromSeaPass(m, 'subTexel'); } });
    this.standLod = stand; logStandMem(this.v.id, stand.meshes, src);
    if (this.v !== OAK_VARIANT) { prepStandMeshes(stand, this.wg); return joinFieldPool(stand, this.v); }
    // HAB H2a: cut the approved stand footprint + one crown gap out of the field.
    const cut = standCut(spec.positions, crownR);
    // HAB H1: post-build setup and the flag-gated far draw live in their own module.
    this.farImp = await finishStandSetup({ stand, spec, hx, hz, wg: this.wg, data,
      scene: this.deps.scene, owned: this.owned, treeScale: this.v.heightM / MAX_H, seed: this.deps.config.seed,
      mix: OAK_MIX, buildM: MAX_H, heightAt: (x, z) => height.heightAt(x, z), seaLevel: WATER_V1.seaLevelM, cut,
      packRoot: urlParams().get('farPack')
        || `${import.meta.env.BASE_URL.replace(/\/$/, '')}/packs` });
  }

  /** LAB V2: orbit camera on the oak + the lab's settings panel, wired to this tree's uniforms. */
  private async mountLab(o: {
    lod: { setDensity(d: number): void; setBirth(b: number): void; setLambda(f: number | null): void };
    u: Record<string, THREE.IUniform>; scaleU: { value: number };
    sp: { phenology: Parameters<typeof import('../../config/trees/phenology').phenologyAt>[0] };
    pheno: typeof import('../../config/trees/phenology'); prof: typeof import('../../config/trees/profile');
    x: number; z: number; groundY: number; birthAt: (hM: number) => number;
  }): Promise<void> {
    const [{ OrbitControls }, panel] = await Promise.all([
      import('three/examples/jsm/controls/OrbitControls.js'), import('../../lab/tree/settingsPanel')]);
    const { camera, renderer } = this.deps;
    const look = new THREE.Vector3(o.x, o.groundY + this.v.heightM * 0.5, o.z);
    const params = urlParams();
    if (!params.has('cam')) { camera.position.set(o.x + 14, o.groundY + 4, o.z + 18); camera.lookAt(look); }
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(look); controls.enableDamping = false; controls.update();
    this.orbit = controls;
    const profile = o.prof.profileFromQuery(params); profile.heightM = this.v.heightM;
    const u = o.u;
    panel.createSettingsPanel(profile, {
      views: ['game'],
      season: (doy) => { const s = o.pheno.phenologyAt(o.sp.phenology, doy);
        (u.uPheno!.value as THREE.Vector4).set(s.leafFrac, s.sizeFrac, s.turnFrac, 0);
        (u.uPhenoGreen!.value as THREE.Vector3).set(...s.green); (u.uPhenoTurn!.value as THREE.Vector3).set(...s.turned); },
      density: (d) => { u.uDensity!.value = Math.min(1, d / (o.prof.OAK_MAX_DENSITY * 2.3)); o.lod.setDensity(u.uDensity!.value as number); },
      width: (w) => { u.uLeafWidth!.value = w; },
      size: (h) => { o.scaleU.value = h / MAX_H; const b = o.birthAt(h); o.lod.setBirth(b); u.uBirth!.value = b; },
      view: () => {}, human: () => {},
      lod: (v) => o.lod.setLambda(v >= '0' && v <= '3' ? Number(v) / 3 : null),
      lambda: (f) => o.lod.setLambda(f),
      rebuild: () => { location.reload(); },
    });
  }

  private orbit: { update(): void } | null = null;

  /** The hero rule (heroSystem.armCasters): wood + leaves cast like a tree, `?rk=TREE` kills both.
   *  Only the every-4th-leaf caster mesh (the last of `meshes`) goes to the sun. */
  private armCasters(woodMesh: THREE.Mesh, woodMat: THREE.ShaderMaterial, meshes: THREE.Mesh[],
    leafMat: THREE.ShaderMaterial): void {
    if (!shadowPassesOn()) return;
    const depthFrag = resolveGlsl(shadowDepthSrc);
    const woodCache = new Map<THREE.Material, THREE.ShaderMaterial>();
    const leafCache = new Map<THREE.Material, THREE.ShaderMaterial>();
    const caster = meshes[meshes.length - 1]!;
    const on = (): boolean => REAL_V1.shadow.casters.tree && !vegCastKilled('TREE');
    // OAK4-C: the shadow depth programs are NOT given WIND_POSE. The cast-leaf mesh has no
    // vnode attribute (it carries aLeafC instead), so the pose branch would overflow the
    // 16-attribute cap (T1). Playbook §4 accepts lagging/unswayed leaf shadows in lab v2.
    const depthFor = (main: THREE.ShaderMaterial, cache: Map<THREE.Material, THREE.ShaderMaterial>) => {
      if (this.wg) return treeDepthFor(main); // HQ5: generated TSL depth twin, same vertex node
      const m = depthMaterialFor(main, cache, depthFrag, {});
      if (m.defines && 'WIND_POSE' in m.defines) {
        m.defines = { ...m.defines };
        delete m.defines.WIND_POSE;
        m.needsUpdate = true;
      }
      return m;
    };
    registerCaster({ provider: () => (on() ? [woodMesh] : []),
      depthFor: () => depthFor(woodMat, woodCache), cascades: ALL_CASCADES });
    registerCaster({ provider: () => (on() && caster.visible ? [caster] : []),
      depthFor: () => depthFor(leafMat, leafCache), cascades: ALL_CASCADES });
  }

  update(dt: number): void { this.accDt += dt; if (this.tickSerial === this.frameSerial) return;
    this.tickSerial = this.frameSerial; const stepDt = this.accDt; this.accDt = 0; if (!this.tick) return;
    const cam = this.deps.camera.position;
    this.treeU.uCamXZ.value.set(cam.x, cam.z); syncTreeLook(this.treeU); this.orbit?.update();
    // OAK4-C: the pose pass is a shared service; this is its one per-frame driver. It reads
    // the game's single wind field (U), so wind on the sea and on the leaves is the same gust.
    if (this.windPose) {
      const over = urlParam('windspeed'); // GC3: per-frame URL read -> one shared cache
      this.windPose.update(this.deps.renderer, {
        time: U.uTime.value, dirX: U.uWindDir.value.x, dirZ: U.uWindDir.value.y,
        speedMps: over !== null ? Number(over) : U.uWindSpeed.value, gust: U.uGust.value
      });
    }
    this.standLod?.update(this.deps.camera, stepDt); syncFarKeep(this.farImp, this.standLod?.farKeep() ?? null);
    if (this.v === OAK_VARIANT) syncFieldCull(this.deps.camera); // the primary drives every pool
    this.tick(cam, stepDt);
    if (this.v === OAK_VARIANT) syncStandVariants(); // R6d: iterates every variant - primary calls once
  }

  /** Another part of the Earth: this habitat's trees go, the next one's are planted once the player has landed; they come in
   *  as after a first start, and no journey waits for them. A second journey lets a planting end before it clears it away. */
  async renew(landed: Promise<void>): Promise<void> {
    this.planting = this.planting.then(() => { this.tick = null; this.farImp = null; this.dispose(); return landed; })
      .then(() => this.ptParams ? this.buildPtStand(this.ptParams) : undefined).catch((e: unknown) => console.error('forest of the new place:', e));
  }
  dispose(): void { for (const o of this.owned.splice(0).reverse()) o.dispose(); } render(): void { this.frameSerial++; } // dedupe serial per rendered frame
}

/** Build the SOTM oak system (only ever called behind `sotmOakOn()`, systems.ts). */
export function createSotmOakSystem(deps: SystemDeps): System {
  return new SotmOakSystem(deps);
}

/** K4: the primary plus, with the field on, one pool-only system per other planted row, so the
 *  nearest trees of every size are meshes (KINDS_AT_SCALE 4.2). */
export function createSotmOakSystems(deps: SystemDeps): System[] {
  const rest = urlParam('field') === '1' ? OAK_MIX.filter((m) => m.row !== OAK_VARIANT) : [];
  return [new SotmOakSystem(deps), ...rest.map((m) => new SotmOakSystem(deps, m.row))];
}
