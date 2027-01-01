/* terrainNodeStore.ts - the resident terrain tiles: spawn, bake request,
 * upload, drop.
 *
 * A node key is `level/ix/iz` (also the worker pool's cancellation key).
 * spawn() builds the node's mesh + material and submits the bake; the result
 * waits in `pending` for the per-frame upload budget; applyChunk() uploads it
 * and marks the node streamed (TerrainSystem decides when it may draw); drop()
 * frees the mesh and recycles the tile textures.
 * Data per node: RGBA32F heights (rgb = the three LOD cut channels at the
 * node's own vertex step) + the same on the parent lattice, and three RGBA16F
 * normal grids (xy own step, zw parent step), straight from workers/terrainJob.
 * Nothing here depends on the camera: a tile is uploaded once, never re-baked.
 * How to change safely: a cancelled bake belongs to a spawn the entry may have
 *   already replaced, so only the matching spawnSeq may drop it (otherwise a
 *   re-spawn kills its own successor forever). */
import * as THREE from 'three';
import { tileProfile } from '../../debug/tileProfile';
import type { LodNode } from './quadtree';
import { createTerrainMaterial, makePlaceholder, type TerrainNodeUniforms } from './terrainMaterial';
import { TERRAIN_TSL_PLACEHOLDERS, type TerrainTemplateTsl } from './terrainMaterialTsl';
import { createTerrainShellTemplate, type TerrainShellTemplateTsl } from './terrainShellTsl';
import { TileTexturePool } from './tileTexturePool';
import { createTerrainPool } from '../../workers/terrainPool';
import { CancelledError } from '../../workers/pool';
import type { ChunkResult } from '../../workers/terrainJob';
import { TileEase, type TileArrays } from './tileEase';
import type { DemSource } from '../../world/dem/demMap';
import type { Config } from '../../core/config';

export const GRID_N = 65; // matches quadtree.GRID and the shader's texel lattice

export interface NodeEntry {
  mesh: THREE.Mesh;
  mat: THREE.Material;
  u: TerrainNodeUniforms;
  /** PT.14: this node's fur-shell layer stack (null unless `?gsh=1` on WebGPU) */
  shell: THREE.InstancedMesh | null;
  shellMat: THREE.Material | null;
  uShell: TerrainNodeUniforms | null;
  streamed: boolean;
  /** frame / ms this node was last kept (LRU eviction) */
  lastUsed: number;
  lastUsedMs: number;
  /** CPU copies of the uploaded tiles (probe, seam and alias metrics) */
  heights: Float32Array | null;
  heightsParent: Float32Array | null;
  normals: Uint16Array[] | null;
  /** edge weights written to the shader this frame (reused tuple) */
  blend: [number, number, number, number];
  /** ms when spawned / when the result was queued for upload (0 = not queued) */
  spawnMs: number;
  /** ms when it took over from its parent on screen (0 = it did not) */
  arriveMs: number;
  queuedMs: number;
  /** identity of this entry's own bake request */
  spawnSeq: number;
  /** the chunk's real vertical extent, metres (valid once streamed) */
  minY: number;
  maxY: number;
  /** the ground window its tile was baked from; `again` while a newer tile is on its way */
  at: ChunkResult['at'];
  again: boolean;
  /** on its way from the tile it showed to a newer one */
  ease: TileEase | null;
}

/** Node identity `level/ix/iz`. */
export const nodeKey = (n: LodNode): string => `${n.level}/${n.x / n.size}/${n.z / n.size}`;

/** Parent key or null at the root (half-integer indices are legal: the root is `0/-0.5/-0.5`). */
export function parentKey(key: string): string | null {
  const [lvl, ix, iz] = key.split('/');
  const level = Number(lvl);
  if (level <= 0) return null;
  return `${level - 1}/${Number(ix) / 2}/${Number(iz) / 2}`;
}

/** Tiles eased in one frame: five small uploads each. */
const EASES_PER_FRAME = 2;
const TEX_SLOTS = ['uHeight', 'uHeightParent', 'uNormalFull', 'uNormalMid', 'uNormalLow'] as const;

export class TerrainNodeStore {
  readonly nodes = new Map<string, NodeEntry>();
  /** FIX B3: cached alternate-template material per (template, node key). */
  private readonly swapCache = new Map<TerrainTemplateTsl, Map<string, { mat: THREE.Material; u: TerrainNodeUniforms }>>();
  /** baked results waiting for the per-frame upload budget */
  readonly pending: ChunkResult[] = [];
  readonly pool;
  readonly placeholder = makePlaceholder();
  private readonly textures: TileTexturePool;
  /** PT.14 CP1: the shell template (`?gsh=1`, WebGPU only - null on the GLSL path) */
  private readonly shellTemplate: TerrainShellTemplateTsl | null;
  spawned = 0;
  dropCancel = 0;
  private firstStream: (() => void) | null;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly geometry: THREE.BufferGeometry,
    private readonly config: Config,
    dem: DemSource | null,
    private tsl: TerrainTemplateTsl | null,
    linearFloat: boolean,
    upload: ((t: THREE.Texture) => void) | undefined,
    onFirstStream: () => void
  ) {
    this.shellTemplate = tsl && config.gsh === 1
      ? createTerrainShellTemplate({ shells: config.gshN, heightM: config.gshH })
      : null;
    // the pool hands the survey window to every worker slot once
    this.pool = createTerrainPool(dem);
    this.textures = new TileTexturePool(GRID_N, linearFloat ? THREE.LinearFilter : THREE.NearestFilter, upload);
    this.firstStream = onFirstStream;
  }

  /** Mark the nodes that take over from their parent this frame: they start as its shape and ease to their own. */
  noteArrivals(before: ReadonlySet<string>, now: readonly string[], ms: number): void {
    for (const key of now) {
      const up = before.has(key) ? null : parentKey(key), e = up && before.has(up) ? this.nodes.get(key) : undefined;
      if (e) e.arriveMs = ms;
    }
  }

  isStreamed(level: number, x: number, z: number, size: number): boolean {
    return this.nodes.get(`${level}/${x / size}/${z / size}`)?.streamed === true;
  }

  /** The node's material, with the URL A/B switches applied (GLSL path). */
  private makeMaterial(): { mat: THREE.Material; u: TerrainNodeUniforms } {
    const p = this.placeholder;
    const { mat, u } = this.tsl ? this.tsl.make() : createTerrainMaterial(p, p, p, p, p);
    const c = this.config;
    if (!c.turf && 'uTurfOn' in u) u.uTurfOn.value = 0; // `?turf=0`
    if (!c.mossPhoto && 'uMossPhoto' in u) u.uMossPhoto.value.w = 0; // `?mosspot=0`
    if (!c.mossBump && 'uMoss' in u) u.uMoss.value.y = 0; // `?mossbump=0`
    if (!c.mossGround && 'uMoss' in u) u.uMoss.value.x = 0; // `?mossgl=0`
    return { mat, u };
  }

  /** GROUND-V2 B3 fix: switch every live CDLOD node between the compile-time
   * bump / no-bump templates when the camera crosses the 60 m altitude gate,
   * copying its per-node uniform values (textures, origin, morph, edge blend).
   * A runtime uniform branch still cost ~0.55 ms at fly650; no code in the far
   * graph costs nothing. */
  setTemplate(tsl: TerrainTemplateTsl): void {
    if (tsl === this.tsl) return;
    this.tsl = tsl;
    // Cache both material sets per node: disposing ~200 materials in one frame
    // caused a 1.2 s WebGPU hitch at the first altitude swap.
    let cache = this.swapCache.get(tsl);
    if (!cache) { cache = new Map(); this.swapCache.set(tsl, cache); }
    for (const [key, e] of this.nodes) {
      let made = cache.get(key);
      if (!made) {
        made = this.makeMaterial();
        cache.set(key, made);
      }
      const a = e.u as unknown as Record<string, { value: unknown }>;
      const b = made.u as unknown as Record<string, { value: unknown }>;
      for (const k of Object.keys(a)) if (b[k]) b[k]!.value = a[k]!.value;
      e.mat = made.mat;
      e.u = made.u;
      e.mesh.material = made.mat;
    }
  }

  spawn(key: string, n: LodNode, frame: number): NodeEntry {
    const { mat, u } = this.makeMaterial();
    const mesh = new THREE.Mesh(this.geometry, mat);
    mesh.frustumCulled = false; // culled by TerrainSystem against the real bounds
    mesh.visible = false;
    this.scene.add(mesh);
    // PT.14 CP1: one instanced shell stack sharing this geometry + the node's
    // uniform VALUES (syncShell mirrors them); visibility rides the terrain's.
    let shell: THREE.InstancedMesh | null = null;
    let shellMat: THREE.Material | null = null;
    let uShell: TerrainNodeUniforms | null = null;
    if (this.shellTemplate) {
      const made = this.shellTemplate.make(mat);
      shellMat = made.mat;
      uShell = made.u;
      shell = new THREE.InstancedMesh(this.geometry, shellMat, this.shellTemplate.shells);
      shell.frustumCulled = false;
      shell.visible = false;
      shell.castShadow = false;
      shell.receiveShadow = false;
      this.scene.add(shell);
    }
    const now = performance.now();
    const entry: NodeEntry = {
      mesh, mat, u, shell, shellMat, uShell,
      streamed: false,
      lastUsed: frame,
      lastUsedMs: now,
      heights: null,
      heightsParent: null,
      normals: null,
      blend: [0, 0, 0, 0],
      spawnMs: now,
      arriveMs: 0,
      spawnSeq: ++this.spawned,
      queuedMs: 0,
      minY: 0,
      maxY: 0,
      at: undefined,
      again: false,
      ease: null
    };
    this.nodes.set(key, entry);
    this.request(key, n, entry.spawnSeq);
    return entry;
  }

  private request(key: string, n: LodNode, token: number): void {
    const rect = { x0: n.x, z0: n.z, step: n.size / (GRID_N - 1), n: GRID_N };
    this.pool
      .submit({ type: 'chunk:request', payload: { seed: this.config.seed, key, level: n.level, rect }, key, priority: n.dist })
      .then(
        (res) => {
          const tp = tileProfile.enabled ? performance.now() : 0;
          const qe = this.nodes.get(res.key);
          if (qe) qe.queuedMs = performance.now();
          this.pending.push(res);
          if (tileProfile.enabled) tileProfile.add('terrain.resultCallback', performance.now() - tp);
        },
        (err: unknown) => {
          if (!(err instanceof CancelledError)) {
            console.error('chunk failed', key, err);
            this.drop(key);
            return;
          }
          this.dropCancel++;
          const e = this.nodes.get(key);
          if (e && e.spawnSeq === token) this.drop(key);
        }
      );
  }

  /** Bake a drawn node again (the ground window moved over it); its present tile shows until then. */
  rebake(key: string, n: LodNode): void {
    const e = this.nodes.get(key);
    if (!e || e.again) return;
    e.again = true;
    this.request(key, n, e.spawnSeq);
  }

  /** PT.14 CP1: mirror the terrain node's uniform VALUES into its shell stack
   *  (the shell material reads the same slots; called after every terrain write
   *  site - setNodeUniforms per frame and applyChunk on texture upload). */
  syncShell(entry: NodeEntry): void {
    const s = entry.uShell;
    if (!s) return;
    const u = entry.u;
    s.uOrigin.value.copy(u.uOrigin.value);
    s.uSize.value = u.uSize.value;
    s.uMorph.value = u.uMorph.value;
    if (s.uArrive && u.uArrive) s.uArrive.value = u.uArrive.value;
    s.uMorphCam.value.copy(u.uMorphCam.value);
    s.uMorphSplit.value = u.uMorphSplit.value;
    s.uSkirtH.value = u.uSkirtH.value;
    s.uCamXZ.value.copy(u.uCamXZ.value);
    s.uEdgeBlend.value.copy(u.uEdgeBlend.value);
    s.uHeight.value = u.uHeight.value;
    s.uHeightParent.value = u.uHeightParent.value;
    s.uNormalFull.value = u.uNormalFull.value;
    s.uNormalMid.value = u.uNormalMid.value;
    s.uNormalLow.value = u.uNormalLow.value;
  }

  /** Upload one baked tile and mark its node streamed. */
  applyChunk(key: string, res: ChunkResult): void {
    const entry = this.nodes.get(key);
    if (!entry) return;
    const tp = tileProfile.enabled ? performance.now() : 0;
    entry.queuedMs = 0;
    entry.at = res.at;
    if (entry.streamed) {
      const { heights, heightsParent, normals } = entry;
      entry.minY = Math.min(entry.minY, res.minY);
      entry.maxY = Math.max(entry.maxY, res.maxY);
      entry.ease = new TileEase({ height: heights!, heightParent: heightsParent!, normals: normals as ChunkResult['normals'] }, res, performance.now());
      return;
    }
    entry.again = false;
    this.showTile(entry, res);
    const tpTex = tileProfile.enabled ? performance.now() : 0;
    entry.minY = res.minY;
    entry.maxY = res.maxY;
    entry.streamed = true;
    const tpSet = tileProfile.enabled ? performance.now() : 0;
    if (this.firstStream) {
      this.firstStream();
      this.firstStream = null;
    }
    if (tileProfile.enabled) {
      const end = performance.now();
      tileProfile.add('apply.textureUpload', tpTex - tp);
      tileProfile.add('apply.uniformSet', tpSet - tpTex);
      tileProfile.add('apply.firstStream', end - tpSet);
    }
  }

  /** One step for every tile on its way to newer ground, some each frame. */
  easeTiles(ms: number): void {
    let left = EASES_PER_FRAME;
    for (const [key, e] of this.nodes) {
      const a = e.ease?.at(ms);
      if (!a) continue;
      // to the back of the queue, or the first tiles would use up every frame's turns
      this.nodes.delete(key);
      this.nodes.set(key, e);
      this.showTile(e, a);
      if (e.ease!.done) { e.ease = null; e.again = false; }
      if (--left <= 0) return;
    }
  }

  private showTile(entry: NodeEntry, a: TileArrays): void {
    this.releaseTiles(entry);
    const tex = this.textures, [full, mid, low] = a.normals;
    entry.u.uHeight.value = tex.take('f32', a.height);
    entry.u.uHeightParent.value = tex.take('f32', a.heightParent);
    entry.u.uNormalFull.value = tex.take('f16', full!);
    entry.u.uNormalMid.value = tex.take('f16', mid!);
    entry.u.uNormalLow.value = tex.take('f16', low!);
    entry.heights = a.height;
    entry.heightsParent = a.heightParent;
    entry.normals = a.normals;
    this.syncShell(entry);
  }

  private releaseTiles(entry: NodeEntry): void {
    for (const name of TEX_SLOTS) {
      const t = entry.u[name].value as THREE.DataTexture;
      // placeholders (GLSL and the TSL backend's own) are shared: never pooled
      if (t === this.placeholder || TERRAIN_TSL_PLACEHOLDERS.includes(t)) continue;
      this.textures.release(name === 'uHeight' || name === 'uHeightParent' ? 'f32' : 'f16', t);
    }
  }

  /** Another land lies here now: the wide tiles reach both, and would stand in it with the old heights. */
  dropAll(): void {
    for (const key of [...this.nodes.keys()]) this.drop(key);
    this.pending.length = 0;
  }

  drop(key: string): void {
    const entry = this.nodes.get(key);
    if (!entry) return;
    this.nodes.delete(key);
    const pi = this.pending.findIndex((p) => p.key === key);
    if (pi >= 0) this.pending.splice(pi, 1);
    this.scene.remove(entry.mesh);
    if (entry.shell) { this.scene.remove(entry.shell); entry.shell.dispose(); }
    entry.shellMat?.dispose();
    this.releaseTiles(entry);
    entry.mat.dispose();
    for (const cache of this.swapCache.values()) {
      const alt = cache.get(key);
      if (alt) { alt.mat.dispose(); cache.delete(key); }
    }
  }

  dispose(): void {
    for (const key of [...this.nodes.keys()]) this.drop(key);
    this.textures.dispose();
    this.pool.dispose();
    this.placeholder.dispose();
  }
}
