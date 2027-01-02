/* terrainSystem.ts - stream and draw the CDLOD terrain.
 *
 * Per frame (update):
 *   1 traverse     the quadtree around the camera -> `out` (a hole-free
 *                  partition whose every node is resident) + `frontier` (the
 *                  refinement the camera is about to need)
 *   2 keep         out + frontier + all their ancestors (the fallback cover:
 *                  the resident set stays a connected subtree, so no camera move
 *                  can open a hole); frontier nodes are requested, off-view too
 *   3 evict        nodes outside `keep` for idleEvictSeconds (LRU)
 *   4 show         exactly `out`, culled against each node's real bounds, with
 *                  per-node uniforms (morph, rim edge blend, tile state)
 *   5 upload       baked tiles within the per-frame count + time budget
 *   6 telemetry    holes (must stay 0), inFlight, census, height probe, LOD histogram
 * Parts: TerrainNodeStore (spawn/bake/upload/drop), TileTexturePool,
 *   TerrainDiagnostics (seam/probe/alias/census/tileScan), nodeCull, edgeBlend.
 * Invariants: ONLY nodes in `out` may be visible (a landed frontier chunk drawn
 *   over its parent z-fights); a quadrant refines only when all four children
 *   are resident; `ready` resolves when the first node streamed (no void shots);
 *   uploads are budgeted (bulk uploads in one frame are the p99 hitch source).
 * How to change safely: keep morph/skirt uniforms in step with the shader
 *   header; never bake heights into geometry (the vertex shader samples them at
 *   the MORPHED position - that is what kills geomorph pops). */
import { pageSearch } from '../../core/pageSearch';
import { wasDrawn } from '../drawWhenBuilt';
import { fineCovers, sameLand } from '../../world/earth/groundWindow';
import * as THREE from 'three';
import { nearestM, traverse, type LodNode } from './quadtree';
import { buildNodeTemplate } from './nodeGeometry';
import { createTerrainMaterialTsl, syncTerrainTsl, type TerrainTemplateTsl } from './terrainMaterialTsl';
import type { TerrainNodeUniforms } from './terrainMaterial';
import { edgeBlendFor } from './edgeBlend';
import type { SeamStats } from './seamCheck';
import type { AliasStats } from './aliasing';
import { nodeIntersectsFrustum } from './nodeCull';
import { CameraFrustum } from '../shared/cameraFrustum';
import { GROUND_BUMP_V1, HEIGHT_V1, LOD_V1, TERRAIN_RENDER } from '../../config/terrain';
import { createHeightField } from '../../world/height/createField';
import type { DemSource } from '../../world/dem/demMap';
import type { Config } from '../../core/config';
import type { DrawnNodeInfo, System, TerrainStreamStats } from '../../app/systems';
import type { Params } from '../../app/params';
import { nodeKey, parentKey, TerrainNodeStore, type NodeEntry } from './terrainNodeStore';
import { TerrainDiagnostics, type TileScanRow } from './terrainDiagnostics';
import { registerSeaPassDynamicHide } from '../shared/seaPassHidden';
import { FAR_SHELL_V1 } from '../../config/ground/farShells';

/** Metres of slack around the sea plane before a terrain tile counts as wholly on one side
 *  of it (waves, the refraction uv offset, the parent-blend morph). */
const SEA_PASS_TILE_MARGIN_M = 6, /* ?bump=0: debug */ BUMP_ON = new URLSearchParams(pageSearch()).get('bump') !== '0';

export type { TileScanRow } from './terrainDiagnostics';

/** What this system needs from a renderer, on either backend. */
export interface TerrainRenderer {
  domElement: { height: number };
  extensions?: { has(name: string): boolean };
  hasFeature?: (name: string) => boolean;
  /** WebGL only: upload a texture NOW instead of at its first draw */
  initTexture?(texture: THREE.Texture): void;
}

/** Height range for nodes with no data yet (no streamed ancestor either): the
 * tuned bounds of the height field. Over-estimating keeps a node drawn one frame
 * longer instead of culling visible ground. */
const GLOBAL_MIN_Y = HEIGHT_V1.seaFloorM;
const GLOBAL_MAX_Y = HEIGHT_V1.plainsMaxM + HEIGHT_V1.mountainMaxM + HEIGHT_V1.detailAmpM;

/** Draw order of the ground: after every solid thing (0), before the sea (1). */
const GROUND_ORDER = 0.5;

export class TerrainSystem implements System {
  readonly name = 'terrain';
  readonly ready: Promise<void>;
  private readonly store: TerrainNodeStore;
  private readonly diag: TerrainDiagnostics;
  private readonly template = buildNodeTemplate();
  private readonly tsl: TerrainTemplateTsl | null;
  private readonly tslFar: TerrainTemplateTsl | null;
  private bumpMode = true;
  /** GROUND-V2 B3: the camera's 64 m node at 0.25 m lattice, replacing that one
   * CDLOD node (no overlap, boundary on the 1 m neighbour lattice). Only exists
   * when the camera is <= cameraHighCutM above ground, so fly650 pays nothing. */
  private readonly fineMesh: THREE.Mesh | null = null;
  private readonly fineU: TerrainNodeUniforms | null = null;
  private fineHost: NodeEntry | null = null;
  private readonly cpuHeight;
  private readonly keep = new Set<string>();
  private readonly keepKeys: string[] = []; // the out + frontier keys `keep` was built from
  private readonly partIndex = new Set<string>();
  private readonly out: LodNode[] = [];
  private readonly frontier: LodNode[] = [];
  private readonly camFrustum = new CameraFrustum();
  private readonly box = new THREE.Box3();
  private frame = 0;
  private dropLru = 0;
  private hidden = false;
  private stats: TerrainStreamStats;

  constructor(
    private readonly renderer: TerrainRenderer,
    scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly params: Params,
    private readonly config: Config,
    private readonly dem: DemSource | null = null,
    /** material factory: everything else is identical on both backends */
    private readonly materialBackend: 'webgl' | 'webgpu' = 'webgl'
  ) {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.ready = promise;
    this.tsl = materialBackend === 'webgpu' ? createTerrainMaterialTsl(true) : null;
    this.tslFar = materialBackend === 'webgpu' ? createTerrainMaterialTsl(false) : null;
    if (this.tslFar) {
      // FIX B3: the far (no-bump) template is NOT on any node at boot, so
      // preloadShaders() would never compile it. A hidden warm mesh with that
      // material is forced visible for one preload render, building its WGSL
      // program + ANGLE pipeline BEFORE the loading screen ends; crossing 60 m
      // altitude then only swaps an already-compiled material.
      const warm = new THREE.Mesh(this.template.geometry, this.tslFar.make().mat);
      warm.name = 'terrain.farTemplateWarm';
      warm.visible = false;
      warm.frustumCulled = false;
      scene.add(warm);
    }
    const linearFloat = materialBackend === 'webgpu'
      ? renderer.hasFeature?.('float32-filterable') === true
      : renderer.extensions?.has('OES_texture_float_linear') === true;
    this.store = new TerrainNodeStore(scene, this.template.geometry, config, dem, this.tsl, linearFloat,
      renderer.initTexture?.bind(renderer), resolve);
    if (this.tsl) {
      const n = Math.round(LOD_V1.minSizeM / GROUND_BUMP_V1.fineStepM) + 1;
      const fine = this.tsl.make();
      this.fineU = fine.u;
      this.fineU.uFineAmp!.value = 1;
      this.fineMesh = new THREE.Mesh(buildNodeTemplate(n).geometry, fine.mat);
      this.fineMesh.name = 'terrain.nearBump';
      this.fineMesh.renderOrder = GROUND_ORDER;
      this.fineMesh.frustumCulled = false;
      this.fineMesh.visible = false;
      scene.add(this.fineMesh);
    }
    this.diag = new TerrainDiagnostics(this.store);
    // the CPU height field the player walks on (the height probe's reference)
    this.cpuHeight = createHeightField(config.seed, dem?.map ?? null);
    this.stats = this.diag.census(performance.now(), 0);
    registerSeaPassDynamicHide((pass, seaY, out) => this.seaPassHide(pass, seaY, out));
  }

  /** The refraction pass samples what lies UNDER the surface, so a drawn tile wholly above
   *  the sea (its streamed minY, plus SEA_PASS_TILE_MARGIN_M for waves and the refraction
   *  offset) is hidden for that pass only. The mirror pass keeps EVERY streamed tile: the
   *  old `maxY < seaY - margin` hide dropped wholly-underwater tiles that still reach the
   *  mirror target, leaving a rectangular hole (the straight light edge in the bay at the
   *  ocean/fogc cams). The refraction-only hide is the measured draw saving. */
  private seaPassHide(pass: 'refraction' | 'reflection', seaY: number, out: THREE.Object3D[]): void {
    if (pass !== 'refraction') return;
    if (this.fineMesh?.visible && this.fineHost && this.fineHost.minY > seaY + SEA_PASS_TILE_MARGIN_M) {
      out.push(this.fineMesh);
    }
    for (const e of this.store.nodes.values()) {
      if (!e.mesh.visible || !e.streamed) continue;
      if (e.minY > seaY + SEA_PASS_TILE_MARGIN_M) {
        out.push(e.mesh);
        if (e.shell?.visible) out.push(e.shell);
      }
    }
  }

  benchHide(hide: boolean): void {
    this.hidden = hide;
    if (hide) for (const e of this.store.nodes.values()) {
      e.mesh.visible = false;
      if (e.shell) e.shell.visible = false;
    }
    if (this.fineMesh) this.fineMesh.visible = false;
  }

  debugTileScan(): TileScanRow[] {
    return this.diag.tileScan();
  }

  update(): void {
    if (this.materialBackend === 'webgpu') syncTerrainTsl(); // TSL binds values, not the U bag
    const nowMs = performance.now();
    const cam = this.camera;
    this.frame++;
    const s = this.store;
    // GROUND-V2 B3 fix: switch the COMPILE-TIME template by camera altitude so
    // fly650 runs a graph with zero hummock vertex/fragment code.
    const bumpEnable = BUMP_ON &&
      cam.position.y - this.cpuHeight.heightAt(cam.position.x, cam.position.z) <= GROUND_BUMP_V1.cameraHighCutM;
    if (bumpEnable !== this.bumpMode && this.tsl && this.tslFar) {
      this.bumpMode = bumpEnable;
      s.setTemplate(bumpEnable ? this.tsl : this.tslFar);
    }
    this.camFrustum.update(cam);
    traverse(cam.position.x, cam.position.z, LOD_V1, this.out, this.frontier, (l, x, z, size) => s.isStreamed(l, x, z, size));
    this.noteArrivals(nowMs);
    for (const e of s.nodes.values()) { e.mesh.visible = false; if (e.shell) e.shell.visible = false; } // only `out` may show
    this.buildKeepSet();
    this.evictIdle(nowMs);
    this.followGround();
    s.easeTiles(nowMs); // before the near tile borrows its host's textures
    const shown = this.showDrawn(nowMs);
    this.uploadPending();
    this.publish(shown, nowMs);
    if (this.hidden) {
      if (this.fineMesh) this.fineMesh.visible = false;
      for (const e of s.nodes.values()) {
        e.mesh.visible = false;
        if (e.shell) e.shell.visible = false;
      }
    }
  }

  private noteArrivals(nowMs: number): void {
    const before = this.partIndex, keys = this.out.map(nodeKey);
    this.store.noteArrivals(before, keys, nowMs);
    before.clear();
    for (const key of keys) before.add(key);
  }

  /** out + frontier (requested, off-view included: the column the camera
   * stands in must refine) + every ancestor of both. */
  private buildKeepSet(): void {
    const keep = this.keep, keys = this.keepKeys;
    let same = keys.length === this.out.length + this.frontier.length, i = 0;
    for (const n of this.out) { const k = nodeKey(n); if (keys[i] !== k) { keys[i] = k; same = false; } i++; }
    for (const n of this.frontier) {
      const key = nodeKey(n);
      if (keys[i] !== key) { keys[i] = key; same = false; }
      i++;
      if (!this.store.nodes.has(key)) this.store.spawn(key, n, this.frame);
    }
    if (same) return; // the same nodes as last frame: so are their ancestors
    keys.length = i;
    keep.clear();
    for (const k of keys) keep.add(k);
    for (const key of [...keep]) {
      for (let p = parentKey(key); p !== null; p = parentKey(p)) keep.add(p);
    }
  }

  /** One drawn node a frame: baked before the fine ground window reached all of it, and it does now. */
  private followGround(): void {
    const at = this.dem?.map.at;
    if (!at) return;
    for (const n of this.out) {
      const key = nodeKey(n), e = this.store.nodes.get(key);
      if (!e?.at || e.again || (e.at.cx === at.cx && e.at.cz === at.cz)) continue;
      if (fineCovers(e.at, n.x, n.z, n.size) || !fineCovers(at, n.x, n.z, n.size)) continue;
      this.store.rebake(key, n);
      return;
    }
  }

  /** Nodes outside the keep set survive idleEvictSeconds (a short camera
   * move costs no re-request). */
  private evictIdle(nowMs: number): void {
    for (const [key, e] of this.store.nodes) {
      if (this.keep.has(key)) {
        e.lastUsed = this.frame;
        e.lastUsedMs = nowMs;
      } else if (nowMs - e.lastUsedMs > TERRAIN_RENDER.idleEvictSeconds * 1000) {
        this.dropLru++;
        this.store.drop(key);
      }
    }
  }

  /** Vertical cull extent: the node's own range, else the nearest streamed
   * ancestor's, else the global range (all conservative). */
  private boundsY(key: string): [number, number] {
    const e = this.store.nodes.get(key);
    if (e?.streamed) return [e.minY, e.maxY];
    for (let p = parentKey(key); p !== null; p = parentKey(p)) {
      const pe = this.store.nodes.get(p);
      if (pe?.streamed) return [pe.minY, pe.maxY];
    }
    return [GLOBAL_MIN_Y, GLOBAL_MAX_Y];
  }

  /** Frustum test on the node's real volume: XZ square, height range, skirt. */
  private onScreen(n: LodNode, key: string): boolean {
    const [y0, y1] = this.boundsY(key);
    return nodeIntersectsFrustum(this.camFrustum.frustum, this.box, n, y0, y1, LOD_V1.skirtFactor);
  }

  /** Show every on-screen node of `out`; returns how many were shown. */
  /** PT.14 CP1: shell stacks shown last frame (draws +this many when `?gsh=1`) */
  shellShown = 0;

  private showDrawn(nowMs: number): number {
    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    this.diag.beginFrame();
    this.shellShown = 0;
    let shown = 0;
    for (const n of this.out) {
      const key = nodeKey(n);
      // traverse() emits only resident nodes, except the root on frame 1
      const e = this.store.nodes.get(key) ?? this.store.spawn(key, n, this.frame);
      e.lastUsed = this.frame;
      // rim blend: 1 on an edge whose neighbour is one level coarser
      const blend = edgeBlendFor(n, this.partIndex);
      for (let i = 0; i < 4; i++) e.blend[i] = blend[i]!;
      e.u.uEdgeBlend.value.set(e.blend[0], e.blend[1], e.blend[2], e.blend[3]);
      this.diag.addSeam(key, n, e, cx, cz);
      if (!this.onScreen(n, key)) continue; // resident but off-view: hidden
      this.setNodeUniforms(n, e, nowMs);
      e.mesh.visible = true;
      // all tiles sit at the origin, so three cannot sort them: near before far and behind what stands on
      // them, or whole hillsides are shaded and then covered (11 % of a frame at Bromo's viewpoint)
      const nearM = nearestM(n, cx, cz);
      e.mesh.renderOrder = GROUND_ORDER + nearM * 1e-6;
      // PT.14 CP1: the fur shells ride the same node, only inside the far band
      // (nearest point within bandOut, farthest at/past bandIn - the shader
      // fades both edges, this test just skips hopeless draws).
      if (e.shell) {
        const dxF = Math.max(Math.abs(n.x - cx), Math.abs(n.x + n.size - cx));
        const dzF = Math.max(Math.abs(n.z - cz), Math.abs(n.z + n.size - cz));
        // PT.14 CP2: skip nodes under ~40 px on screen - fur there is invisible
        // but still costs the draw (size px = size * (h/2) / (dist * tan(fov/2))).
        const distC = Math.hypot(n.x + n.size / 2 - cx, n.z + n.size / 2 - cz);
        const px = n.size * (this.renderer.domElement.height * 0.5)
          / Math.max(1, distC * Math.tan(this.camera.fov * Math.PI / 360));
        e.shell.visible = nearM <= FAR_SHELL_V1.bandOutM[1]
          && Math.hypot(dxF, dzF) >= FAR_SHELL_V1.bandInM[0]
          && px >= 40;
        if (e.shell.visible) this.shellShown++;
      }
      this.diag.addDrawn(n, e);
      shown++;
    }
    this.updateFineNode(cx, cz);
    return shown;
  }

  /** GROUND-V2 B3: replace the camera's own finest CDLOD node with the 0.25 m
   * displaced patch, and disable it entirely when the camera is > 60 m above
   * the ground (fly650) so neither the fine mesh nor its vertex shader runs. */
  private updateFineNode(cx: number, cz: number): void {
    const fine = this.fineMesh, dst = this.fineU;
    if (!fine || !dst) return;
    const above = this.camera.position.y - this.cpuHeight.heightAt(cx, cz);
    if (above > GROUND_BUMP_V1.cameraHighCutM) {
      fine.visible = false;
      this.fineHost = null;
      return;
    }
    let host: NodeEntry | null = null;
    for (const n of this.out) {
      if (n.size !== LOD_V1.minSizeM || cx < n.x || cx > n.x + n.size || cz < n.z || cz > n.z + n.size) continue;
      const e = this.store.nodes.get(nodeKey(n));
      if (e?.streamed && e.mesh.visible) { host = e; break; }
    }
    if (!host) { fine.visible = false; this.fineHost = null; return; }
    this.fineHost = host;
    const u = host.u;
    dst.uOrigin.value.copy(u.uOrigin.value);
    dst.uSize.value = u.uSize.value;
    dst.uMorph.value = u.uArrive?.value ?? 0;
    if (dst.uArrive && u.uArrive) dst.uArrive.value = u.uArrive.value;
    dst.uMorphCam.value.copy(u.uMorphCam.value);
    dst.uMorphSplit.value = u.uMorphSplit.value;
    dst.uSkirtH.value = u.uSkirtH.value;
    dst.uCamXZ.value.copy(u.uCamXZ.value);
    dst.uEdgeBlend.value.copy(u.uEdgeBlend.value);
    dst.uTileState.value.copy(u.uTileState.value);
    dst.uHeight.value = u.uHeight.value;
    dst.uHeightParent.value = u.uHeightParent.value;
    dst.uNormalFull.value = u.uNormalFull.value;
    dst.uNormalMid.value = u.uNormalMid.value;
    dst.uNormalLow.value = u.uNormalLow.value;
    dst.uFineAmp!.value = 1;
    fine.visible = true;
    host.mesh.visible = !wasDrawn(fine); // no hole while the near tile's shader is made
  }

  private setNodeUniforms(n: LodNode, e: NodeEntry, nowMs: number): void {
    const u = e.u;
    const c = this.camera.position;
    u.uOrigin.value.set(n.x, n.z);
    u.uSize.value = n.size;
    const t = e.arriveMs > 0 ? Math.min(1, (nowMs - e.arriveMs) / TERRAIN_RENDER.arriveMs) : 1, left = 1 - t * t * (3 - 2 * t);
    u.uMorph.value = Math.max(n.morph, left);
    if (u.uArrive) u.uArrive.value = left;
    u.uMorphCam.value.set(c.x, c.z); // shading morph keyed on the surface point
    u.uCamXZ.value.set(c.x, c.z);
    u.uMorphSplit.value = LOD_V1.k * n.size;
    u.uSkirtH.value = n.size * LOD_V1.skirtFactor;
    if (u.uFineAmp) u.uFineAmp.value = 0;
    // debug view 17: 0 baked, 1 never streamed, 2 queued; y = age in that state
    const st = e.streamed ? 0 : e.queuedMs > 0 ? 2 : 1;
    const ageMs = st === 0 ? 0 : nowMs - (e.queuedMs > 0 ? e.queuedMs : e.spawnMs);
    u.uTileState.value.set(st, ageMs, n.level, 0);
    this.store.syncShell(e); // PT.14 CP1: shells read the same per-node values
  }

  /** At least one tile per frame (progress), then stop at the count or time budget. */
  private uploadPending(): void {
    const s = this.store;
    const p = this.params;
    const t0 = performance.now();
    let uploaded = 0;
    for (let i = 0; i < TERRAIN_RENDER.uploadsPerFrame && s.pending.length > 0; i++) {
      if (uploaded > 0 && t0 + TERRAIN_RENDER.uploadBudgetMs < performance.now()) break;
      const res = s.pending.shift()!, at = this.dem?.map.at;
      if (res.at && at && !sameLand(res.at, at)) s.drop(res.key); // baked before the journey: asked for again
      else if (s.nodes.has(res.key)) { s.applyChunk(res.key, res); uploaded++; }
    }
    p.uploaded = uploaded;
    p.uploadMs = performance.now() - t0;
    if (p.uploadMs > p.uploadMsMax) p.uploadMsMax = p.uploadMs;
    p.pendingUploads = s.pending.length;
  }

  private publish(shown: number, nowMs: number): void {
    const p = this.params;
    const nodes = this.store.nodes;
    // `holes` must stay 0: the traversal never emits a node without data
    p.holes = this.out.reduce((k, node) => k + (nodes.get(nodeKey(node))?.streamed ? 0 : 1), 0);
    p.inFlight = [...nodes.values()].reduce((k, e) => k + (e.streamed ? 0 : 1), 0);
    p.resident = nodes.size;
    p.frontier = this.frontier.length;
    p.drawn = shown;
    this.stats = this.diag.census(nowMs, this.dropLru);
    // the mesh under the eye vs the field the player walks on (gate 0.2-0.3 m)
    const c = this.camera.position;
    const seenY = this.diag.measureHeight(this.out, c.x, c.z);
    p.heightErrorM = seenY === null ? Number.NaN : Math.abs(seenY - this.cpuHeight.heightAt(c.x, c.z));
    for (const k of Object.keys(p.lodStats)) delete p.lodStats[k];
    for (const n of this.out) {
      if (!this.onScreen(n, nodeKey(n))) continue;
      p.lodStats[String(n.level)] = (p.lodStats[String(n.level)] ?? 0) + 1;
    }
  }

  streamStats(): TerrainStreamStats {
    return this.stats;
  }

  nodes(): DrawnNodeInfo[] {
    return this.diag.nodes();
  }

  seamStats(): SeamStats {
    return this.diag.seams();
  }

  aliasStats(): AliasStats {
    return this.diag.alias(this.config.seed, this.camera, this.renderer.domElement.height);
  }

  /** Called behind the flight picture (app/travel.ts). */
  async renew(): Promise<void> { this.store.dropAll(); }

  dispose(): void {
    this.store.dispose();
    this.template.geometry.dispose();
  }
}

/** Factory kept for systems.ts / systemsWebGpu.ts. */
export function createTerrainSystem(
  renderer: TerrainRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  params: Params,
  config: Config,
  dem: DemSource | null = null,
  materialBackend: 'webgl' | 'webgpu' = 'webgl'
): System {
  return new TerrainSystem(renderer, scene, camera, params, config, dem, materialBackend);
}
