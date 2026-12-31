/* tuftField.ts - PT.11: the tuft level (20-150 m) of the meadow LOD chain.
 * Purpose: instanced TreeGen tufts between the blade field's end (30 m under
 * the level-0 arm) and the far patch impostors (full by 120 m), growing
 * exactly where the blades grow: sites come from the pt worker's 'tuft' job
 * (score = the blade field's own density, variant = wetness preset index),
 * streamed per 256 m tile inside a 160 m ring like the plant fields.
 * Inputs: the worker (this file owns one), tuftGeometry per preset (veg/grass),
 * makeTuftMaterial (tuftMaterialTsl.ts), the shared time/wind bag.
 * Outputs: three instanced meshes (meadow/pasture/sedge), one draw each,
 * present only behind `?g11g1=1` (or the `?g11=1` master); inert otherwise.
 * Invariants: submitted tuft triangles are capped (TUFT_TRIS_CAP, stride
 * thinning + a log line when it bites); instance scale is record scale only
 * (no blade is ever widened); the fade curve lives in the material shader.
 * How to change safely: spacing/cap live in config (grassTuft.ts / below);
 * remounts are whole-ring rebuilds on tile-set change - keep them off the
 * per-frame path. */
import * as THREE from 'three';
import { InstancedBufferAttribute, InstancedBufferGeometry } from 'three';
import type { System } from '../../app/systems';
import type { SystemDeps } from '../../app/systemDeps';
import { GROUND_TILE_M } from '../../config/habitat/compositions/groundCover';
import { GRASS_TUFT_SPEC } from '../../config/habitat/compositions/grassTuft';
import { GRASS_V1 } from '../../config/grass';
import { meadowLookRatios } from '../../config/grass/meadowLook';
import { MEADOW_SLOPE_V1 } from '../../config/habitat/compositions/meadowSlope';
import { MEADOW_TRAIL_STYLE } from '../../config/habitat/compositions/meadowSlopeTrail';
import { trailShapeOf } from '../../world/habitat/trail';
import { trailBayFromStyle } from '../../world/habitat/trailBay';
import { tuftGeometry, type TuftPreset } from '../../veg/grass/tuftGeo';
import { makeTuftMaterial, tuftTintFor, type TuftMaterialSet } from './tuftMaterialTsl';
import { U } from '../shared/uniforms';
import { ringTilesFor } from '../shared/tileRing';

/** Presets by the worker's variant index (grassTuft.ts TUFT_PRESETS order). */
const PRESETS: readonly TuftPreset[] = ['meadow', 'pasture', 'sedge'];
/** Tuft heights, metres: the blade canopy is 0.25-0.75 m; tufts sit inside it. */
const PRESET_HEIGHT_M: readonly number[] = [0.42, 0.55, 0.62];
const PRESET_SEED = [7101, 7102, 7103];
/** Hard cap on submitted tuft triangles (playbook budget): stride-thin above. */
const TUFT_TRIS_CAP = 450_000;

export function createTuftField(deps: SystemDeps): System {
  return new TuftField(deps);
}

class TuftField implements System {
  readonly name = 'tuftField';
  readonly perFrame = true; // streaming/upkeep, dt-free
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly deps: SystemDeps;
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly reqOf = new Map<number, string>();
  private started = false;
  private booted = false;
  private demBytes: ArrayBuffer | null = null;
  private demSent = false;
  private readonly trailShape: ReturnType<typeof trailShapeOf>;
  private readonly tiles = new Map<string, Float32Array>();
  private readonly pending = new Set<string>();
  private queue: string[] = [];
  private lastTile = '';
  private readonly baseGeo: THREE.BufferGeometry[] = [];
  private readonly mats: TuftMaterialSet[] = [];
  private readonly meshes: THREE.Mesh[] = [];
  private readonly instGeo: InstancedBufferGeometry[] = [];
  private tris = 0;

  constructor(deps: SystemDeps) {
    this.deps = deps;
    this.scene = deps.scene;
    this.camera = deps.camera;
    const t = MEADOW_SLOPE_V1.trail;
    const polys = [{ path: t.path, ...(t.fadeInM !== undefined ? { fadeInM: t.fadeInM } : {}) },
      ...(t.chain ?? []).map((c) => ({ path: c.path, ...(c.fadeOutM !== undefined ? { fadeOutM: c.fadeOutM } : {}) }))];
    this.trailShape = trailShapeOf(polys, { ...t, bay: trailBayFromStyle(MEADOW_TRAIL_STYLE) }, deps.config.seed);
    this.demBytes = deps.dem?.bytes ?? null;
    // Tuft geometry + materials once (the palette tint from the blade mean).
    const lush = GRASS_V1.grass.lushColour, straw = GRASS_V1.grass.strawColour;
    const bladeMean: [number, number, number] = [
      0.75 * lush[0]! + 0.25 * straw[0]!,
      0.75 * lush[1]! + 0.25 * straw[1]!,
      0.75 * lush[2]! + 0.25 * straw[2]!
    ];
    const ratios = meadowLookRatios();
    const lookSeed = new THREE.Vector3(...ratios.seed);
    const lookStraw = new THREE.Vector3(...ratios.straw);
    const lookAmp = deps.config.g11look ? 1 : 0;
    for (let p = 0; p < 3; p++) {
      const geo = tuftGeometry(PRESETS[p]!, PRESET_SEED[p]!, PRESET_HEIGHT_M[p]!);
      this.baseGeo.push(geo);
      this.mats.push(makeTuftMaterial(tuftTintFor(geo, bladeMean),
        { seed: lookSeed, straw: lookStraw, amp: lookAmp, sedge: p === 2 }));
    }
  }

  update(): void {
    if (!this.started) {
      this.started = true;
      const be = (this.deps.renderer as unknown as { backend?: { isWebGPUBackend?: boolean } }).backend;
      if (be?.isWebGPUBackend !== true) {
        console.warn('[g11tuft] tuft field needs the WebGPU renderer - inert on the WebGL fallback');
        return;
      }
      this.boot();
      return;
    }
    if (!this.booted) return;
    // shared wind/time drive the tuft breeze (same clock the blades use)
    const gust = 0.35 + (U.uWindSpeed.value as number) * 0.09;
    for (let p = 0; p < 3; p++) {
      const m = this.mats[p]!;
      m.uTime.value = U.uTime.value as number;
      m.uGust.value = PRESET_HEIGHT_M[p]! * gust;
    }
    this.stream();
  }

  private boot(): void {
    const worker = new Worker(new URL('../../workers/pt.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent) => this.onReply(e.data as {
      kind?: string; id?: number; records?: ArrayBuffer; error?: string });
    this.worker = worker;
    this.booted = true;
    (window as unknown as { __TUFT?: unknown }).__TUFT = this; // debug handle (fastshot evalJs)
  }

  /** Tiles whose 256 m square intersects the tuft ring around the camera. */
  private ringTiles(cam: THREE.Vector3, r: number): string[] {
    return ringTilesFor(cam.x, cam.z, r, GROUND_TILE_M);
  }

  private stream(): void {
    const cam = this.camera.position;
    const tile = `${Math.floor(cam.x / GROUND_TILE_M)}:${Math.floor(cam.z / GROUND_TILE_M)}`;
    if (tile !== this.lastTile) {
      this.lastTile = tile;
      const ring = this.ringTiles(cam, GRASS_TUFT_SPEC.streamRadiusM);
      const inRing = new Set(ring);
      for (const key of [...this.tiles.keys()]) if (!inRing.has(key)) this.tiles.delete(key);
      this.queue = ring.filter((key) => !this.tiles.has(key) && !this.pending.has(key));
    }
    while (this.queue.length > 0 && this.pending.size < 6) this.request(this.queue.shift()!);
  }

  private request(key: string): void {
    const w = this.worker;
    if (!w) return;
    const [k, j] = key.split(':').map(Number);
    const id = this.nextId++;
    this.reqOf.set(id, key);
    this.pending.add(key);
    const demBytes = this.demSent ? null : this.demBytes;
    this.demSent = true;
    w.postMessage({
      kind: 'groundSites', id, species: 0, tuftKind: 'tuft', seed: this.deps.config.seed,
      demBytes, trailShape: this.trailShape,
      extent: [k! * GROUND_TILE_M, j! * GROUND_TILE_M, (k! + 1) * GROUND_TILE_M, (j! + 1) * GROUND_TILE_M]
    });
  }

  private onReply(m: { kind?: string; id?: number; records?: ArrayBuffer; error?: string }): void {
    if (m.kind !== 'groundSites-result' || m.id === undefined) return;
    const key = this.reqOf.get(m.id);
    if (!key) return;
    this.reqOf.delete(m.id);
    this.pending.delete(key);
    if (m.error || !m.records) { console.warn('[g11tuft] tile failed', key, m.error); return; }
    this.tiles.set(key, new Float32Array(m.records));
    if (this.pending.size === 0 && this.queue.length === 0) this.remount();
  }

  private geoTris(geo: THREE.BufferGeometry): number {
    return geo.index ? geo.index.count / 3 : geo.getAttribute('position').count / 3;
  }

  /** Rebuild the three preset meshes from the cached ring tiles. The tri cap
   * is spent nearest-first: a uniform stride over the tile union thinned the
   * near field (the visible part) to a third of the lattice density. */
  private remount(): void {
    const cam = this.camera.position;
    const maxD2 = 170 * 170; // fade-out ends at 150 m; keep a hysteresis margin
    // collect per-preset instance rows (stride-6 site records) with distance
    const rows: number[][] = [[], [], []];
    const keys = [...this.tiles.keys()].sort();
    for (const k of keys) {
      const t = this.tiles.get(k)!;
      for (let i = 0; i < t.length; i += 6) {
        const dx = t[i]! - cam.x, dy = t[i + 1]! - cam.y, dz = t[i + 2]! - cam.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > maxD2) continue;
        const v = Math.min(2, Math.max(0, Math.round(t[i + 5]!)));
        rows[v]!.push(t[i]!, t[i + 1]!, t[i + 2]!, t[i + 3]!, t[i + 4]!, d2);
      }
    }
    // nearest-first cap across presets (each preset costs its own tris/tuft)
    let totalTris = 0;
    for (let p = 0; p < 3; p++) totalTris += (rows[p]!.length / 6) * this.geoTris(this.baseGeo[p]!);
    if (totalTris > TUFT_TRIS_CAP) {
      // index every candidate once, sort by distance, keep until the cap
      const all: Array<[number, number, number]> = []; // [d2, preset, rowIndex]
      for (let p = 0; p < 3; p++) {
        const r = rows[p]!;
        for (let i = 0; i < r.length; i += 6) all.push([r[i + 5]!, p, i]);
      }
      all.sort((a, b) => a[0] - b[0]);
      const keep: boolean[][] = [new Array(rows[0]!.length / 6).fill(false),
        new Array(rows[1]!.length / 6).fill(false), new Array(rows[2]!.length / 6).fill(false)];
      let spent = 0;
      for (const [, p, i] of all) {
        const cost = this.geoTris(this.baseGeo[p]!);
        if (spent + cost > TUFT_TRIS_CAP) break;
        spent += cost;
        keep[p]![i / 6] = true;
      }
      for (let p = 0; p < 3; p++) {
        const r = rows[p]!, out: number[] = [];
        for (let i = 0; i < r.length; i += 6) if (keep[p]![i / 6]) out.push(r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!, r[i + 4]!);
        rows[p] = out;
      }
      console.info(`[g11tuft] tris ${Math.round(totalTris)} over cap ${TUFT_TRIS_CAP}: nearest-first kept ~${Math.round(spent)}`);
    } else {
      // strip the distance column: rows become stride-5 for the mount loop
      for (let p = 0; p < 3; p++) {
        const r = rows[p]!, out: number[] = [];
        for (let i = 0; i < r.length; i += 6) out.push(r[i]!, r[i + 1]!, r[i + 2]!, r[i + 3]!, r[i + 4]!);
        rows[p] = out;
      }
    }
    // retire the old meshes
    for (const m of this.meshes) this.scene.remove(m);
    for (const g of this.instGeo) g.dispose();
    this.meshes.length = 0;
    this.instGeo.length = 0;
    let inst = 0;
    for (let p = 0; p < 3; p++) {
      const r = rows[p]!;
      const n = r.length / 5;
      if (n <= 0) continue;
      const origins = new Float32Array(n * 3);
      const yawScale = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const src = i * 5;
        origins[i * 3] = r[src]!; origins[i * 3 + 1] = r[src + 1]!; origins[i * 3 + 2] = r[src + 2]!;
        yawScale[i * 2] = r[src + 3]!;
        yawScale[i * 2 + 1] = Math.min(1.6, Math.max(0.5, r[src + 4]!));
      }
      const geo = new InstancedBufferGeometry();
      const base = this.baseGeo[p]!;
      for (const name of Object.keys(base.attributes)) geo.setAttribute(name, base.getAttribute(name)!);
      if (base.index) geo.setIndex(base.index.clone());
      geo.setAttribute('iOrigin', new InstancedBufferAttribute(origins, 3));
      geo.setAttribute('iYawScale', new InstancedBufferAttribute(yawScale, 2));
      geo.instanceCount = n;
      const mesh = new THREE.Mesh(geo, this.mats[p]!.material);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.name = `g11tuft.${PRESETS[p]}`;
      this.scene.add(mesh);
      this.meshes.push(mesh);
      this.instGeo.push(geo);
      inst += n;
    }
    this.tris = 0;
    for (let p = 0; p < 3; p++) this.tris += Math.round((rows[p]!.length / 5) * this.geoTris(this.baseGeo[p]!));
    console.info(`[g11tuft] mounted ${inst} tufts, ~${this.tris} tris`);
  }

  dispose(): void {
    this.worker?.terminate();
    for (const m of this.meshes) this.scene.remove(m);
    for (const g of this.instGeo) g.dispose();
    for (const g of this.baseGeo) g.dispose();
    for (const m of this.mats) m.dispose();
  }
}
