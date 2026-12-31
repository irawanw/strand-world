/* terrainDiagnostics.ts - the terrain's measurements of what it actually drew.
 *
 * All read the CPU copies of the uploaded tiles, so they measure what is on
 * screen, not what was meant:
 *   seam      worst shading step across the drawn partition's shared edges
 *             (seamCheck.ts; the shot harness fails a pose above 2 deg)
 *   probe     the mesh height under the eye vs the CPU height field the player
 *             walks on (heightErrorM; NaN = nothing drawn at the eye)
 *   alias     the lattice staircase near the camera (aliasing.ts)
 *   drawn     the nodes drawn after the cull, with their height range
 *   census    the tile-stream state of every resident node (debug view 17)
 *   tileScan  pool-aliasing audit: does each tile's texture still hold its own data
 * Snapshot objects are reused across frames (no per-frame allocation). */
import * as THREE from 'three';
import type { LodNode } from './quadtree';
import { renderedHeight, type ProbeNode } from './heightProbe';
import { seamStats as measureSeams, type SeamNode, type SeamStats } from './seamCheck';
import { aliasingStats, type AliasNode, type AliasStats } from './aliasing';
import { decodeNormal } from '../../workers/terrainJob';
import { ALIAS_V1, LOD_V1 } from '../../config/terrain';
import type { DrawnNodeInfo, TerrainStreamStats } from '../../app/systems';
import { GRID_N, nodeKey, type NodeEntry, type TerrainNodeStore } from './terrainNodeStore';

/** One row of debugTileScan() (pool-aliasing audit). */
export interface TileScanRow {
  key: string;
  /** the bound texture no longer holds this node's own CPU array */
  mismatch: boolean;
  /** how many uniform slots reference this exact texture */
  shared: number;
  maxOwnDeg: number;
  maxZwDeg: number;
  rimZwDeg: number;
}

const slopeDeg = (nx: number, nz: number): number =>
  (Math.atan(Math.hypot(nx, nz) / Math.sqrt(Math.max(1e-6, 1 - nx * nx - nz * nz))) * 180) / Math.PI;

export class TerrainDiagnostics {
  private readonly seamPool: SeamNode[] = [];
  private seamCount = 0;
  private readonly probePool: ProbeNode[] = [];
  private readonly probeLod = new Float64Array(2);
  private readonly aliasPool: AliasNode[] = [];
  private aliasCount = 0;
  private readonly drawn: DrawnNodeInfo[] = [];
  drawnCount = 0;

  constructor(private readonly store: TerrainNodeStore) {}

  beginFrame(): void {
    this.seamCount = 0;
    this.drawnCount = 0;
  }

  /** Seam snapshot of one drawn-partition node (full cut: the strictest test). */
  addSeam(key: string, n: LodNode, e: NodeEntry, camX: number, camZ: number): void {
    if (!e.normals) return;
    const s = (this.seamPool[this.seamCount++] ??= {
      key, level: 0, x0: 0, z0: 0, step: 0, normal: e.normals[0]!, blend: e.blend, split: 0, camX, camZ
    });
    s.key = key;
    s.level = n.level;
    s.x0 = n.x;
    s.z0 = n.z;
    s.step = n.size / (GRID_N - 1);
    s.normal = e.normals[0]!;
    s.blend = e.blend;
    s.split = LOD_V1.k * n.size;
    s.camX = camX;
    s.camZ = camZ;
  }

  /** One node made visible this frame. */
  addDrawn(n: LodNode, e: NodeEntry): void {
    const d = (this.drawn[this.drawnCount++] ??= { level: 0, x: 0, z: 0, size: 0, morph: 0, y0: 0, y1: 0 });
    d.level = n.level;
    d.x = n.x;
    d.z = n.z;
    d.size = n.size;
    d.morph = n.morph;
    d.y0 = e.minY;
    d.y1 = e.maxY;
  }

  /** Probe + alias snapshots of the streamed drawn partition; returns the
   * rendered height under (cx, cz) or null. */
  measureHeight(out: readonly LodNode[], cx: number, cz: number): number | null {
    let probeCount = 0;
    this.aliasCount = 0;
    for (const n of out) {
      const e = this.store.nodes.get(nodeKey(n));
      if (!e?.streamed || !e.heights || !e.heightsParent) continue;
      const p = (this.probePool[probeCount++] ??= {
        heights: e.heights, heightsParent: e.heightsParent, originX: 0, originZ: 0, size: 0, morph: 0, camX: 0, camZ: 0
      });
      p.heights = e.heights;
      p.heightsParent = e.heightsParent;
      p.originX = n.x;
      p.originZ = n.z;
      p.size = n.size;
      p.morph = n.morph;
      p.camX = cx;
      p.camZ = cz;
      const an = (this.aliasPool[this.aliasCount++] ??= { level: 0, x: 0, z: 0, size: 0, heights: null, camX: 0, camZ: 0 });
      an.level = n.level;
      an.x = n.x;
      an.z = n.z;
      an.size = n.size;
      an.heights = e.heights;
      an.camX = cx;
      an.camZ = cz;
    }
    return renderedHeight(this.probePool, probeCount, cx, cz, this.probeLod);
  }

  seams(): SeamStats {
    return measureSeams(this.seamPool.slice(0, this.seamCount));
  }

  nodes(): DrawnNodeInfo[] {
    return this.drawn.slice(0, this.drawnCount).map((d) => ({ ...d }));
  }

  alias(seed: number, camera: THREE.PerspectiveCamera, canvasHeight: number): AliasStats {
    const focalPx = canvasHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const c = camera.position;
    return aliasingStats(seed, this.aliasPool.slice(0, this.aliasCount), c.x, c.y, c.z,
      ALIAS_V1.radiusM, ALIAS_V1.cellsPerNode, focalPx);
  }

  /** Tile-stream state of every RESIDENT node (a tile that never bakes is
   * usually one the traversal dropped). */
  census(nowMs: number, dropLru: number): TerrainStreamStats {
    const s = this.store;
    let baked = 0;
    let pendingCount = 0;
    let queued = 0;
    let oldest = 0;
    const byLevel: Record<string, { baked: number; pending: number; queued: number }> = {};
    for (const [key, e] of s.nodes) {
      const row = (byLevel[key.slice(0, key.indexOf('/'))] ??= { baked: 0, pending: 0, queued: 0 });
      if (e.streamed) {
        baked++;
        row.baked++;
      } else if (e.queuedMs > 0) {
        queued++;
        row.queued++;
        oldest = Math.max(oldest, nowMs - e.queuedMs);
      } else {
        pendingCount++;
        row.pending++;
        oldest = Math.max(oldest, nowMs - e.spawnMs);
      }
    }
    return {
      total: s.nodes.size, baked, pending: pendingCount, queued,
      oldestPendingMs: Math.round(oldest),
      queuedResults: s.pending.length,
      poolPending: s.pool.pending, poolSlots: s.pool.slotCount,
      poolDispatched: s.pool.dispatched, poolCompleted: s.pool.completed,
      spawned: s.spawned, dropLru, dropCancel: s.dropCancel, byLevel
    };
  }

  /** Pool-aliasing audit: per streamed node, does uNormalLow still hold its
   * own array, how many slots share that texture, and the LOW-cut slopes of
   * the uploaded data (own, parent, parent on the rim). */
  tileScan(): TileScanRow[] {
    const texCount = new Map<THREE.Texture, number>();
    for (const e of this.store.nodes.values())
      for (const name of ['uHeight', 'uHeightParent', 'uNormalFull', 'uNormalMid', 'uNormalLow'] as const) {
        const t = e.u[name].value as THREE.Texture;
        texCount.set(t, (texCount.get(t) ?? 0) + 1);
      }
    const rows: TileScanRow[] = [];
    for (const [key, e] of this.store.nodes) {
      if (!e.streamed || e.normals === null) continue;
      const t = e.u.uNormalLow.value as THREE.DataTexture;
      const up = t.image.data as Uint16Array;
      let maxOwn = 0;
      let maxZw = 0;
      let rimZw = 0;
      for (let j = 0; j < GRID_N; j++)
        for (let i = 0; i < GRID_N; i++) {
          const k = (j * GRID_N + i) * 4;
          const own = slopeDeg(decodeNormal(up[k]!), decodeNormal(up[k + 1]!));
          const zw = slopeDeg(decodeNormal(up[k + 2]!), decodeNormal(up[k + 3]!));
          maxOwn = Math.max(maxOwn, own);
          maxZw = Math.max(maxZw, zw);
          if ((i === 0 || j === 0 || i === GRID_N - 1 || j === GRID_N - 1) && zw > rimZw) rimZw = zw;
        }
      rows.push({ key, mismatch: up !== e.normals[2], shared: texCount.get(t) ?? 0,
        maxOwnDeg: Math.round(maxOwn), maxZwDeg: Math.round(maxZw), rimZwDeg: Math.round(rimZw) });
    }
    return rows;
  }
}
