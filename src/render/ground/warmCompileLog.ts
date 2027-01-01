/* warmCompileLog.ts - staggered warm compile queue + human-readable target label.
 * Purpose: groundSystem's warmQueue compiles each near-tier/field mesh once. The queue
 *   keeps at most ONE compileAsync in flight, waits for it, then starts the next only on
 *   the following requestAnimationFrame, so a ~700-800 ms JS shader-node build lands
 *   one per frame instead of several piling up. Every build logs its wall ms and target;
 *   a build over 100 ms names its mesh/material and node-graph node count. With
 *   `?warmdbg=1` it also wraps NodeManager.getForRender to log every NodeBuilderState
 *   cache miss (sync main render or async warm compile) with its cache key and WGSL hash.
 * Inputs: renderer (WebGPURenderer.compileAsync), camera, scene; meshes pushed by groundSystem.
 * Outputs: console.info/warn lines `[gp] warm compile <ms> ms [SLOW] mesh=... mat=...(nodes=N)`.
 * Invariants: one in-flight promise; read-only target description (seen set, no cycles).
 * How to change safely: keep it observational - never change the materials here. */
import { pageSearch } from '../../core/pageSearch';
import type * as THREE from 'three';

interface NodeLike {
  isNode?: boolean;
  getChildren?: () => Iterable<unknown>;
}

function countMaterialNodes(material: Record<string, unknown>): number {
  const seen = new Set<object>();
  const stack: unknown[] = [];
  for (const key of Object.getOwnPropertyNames(material)) {
    if (key.startsWith('_') || key === 'userData' || key === 'uniforms') continue;
    const value = material[key];
    if (value && typeof value === 'object' && (value as NodeLike).isNode === true) stack.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) if (item && (item as NodeLike).isNode === true) stack.push(item);
    }
  }
  while (stack.length > 0) {
    const node = stack.pop() as NodeLike | undefined;
    if (!node || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (typeof node.getChildren === 'function') for (const child of node.getChildren()) stack.push(child);
  }
  return seen.size;
}

export function describeWarmTarget(mesh: THREE.Object3D): string {
  const raw = (mesh as unknown as { material?: unknown }).material;
  const mats = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Array<Record<string, unknown>>;
  const labels = mats.map((m) => `${String(m.name || m.type || 'material')}(nodes=${countMaterialNodes(m)})`);
  const inst = (mesh as unknown as { count?: number }).count;
  return `mesh=${mesh.name || mesh.type}${inst !== undefined ? `(${inst})` : ''} mat=${labels.join(',') || 'none'}`;
}

interface CompilerLike {
  compileAsync?: (o: THREE.Object3D, c: THREE.Camera, s: THREE.Scene) => Promise<unknown>;
  setRenderTarget?: (t: unknown) => void;
  getRenderTarget?: () => unknown;
  __sceneTarget?: unknown;
}
interface WarmEntry {
  mesh: THREE.Object3D;
  done?: () => void;
  /** compile a visible proxy (same geometry/material) while the field is hidden */
  proxy?: boolean;
}

interface NodeBuilderStateLike {
  vertexShader?: unknown;
  fragmentShader?: unknown;
  bindings?: unknown[];
}
interface ProbeRendererLike {
  _nodes?: {
    getForRender?: (ro: unknown, useAsync?: boolean) => unknown;
    get?: (ro: unknown) => { nodeBuilderState?: NodeBuilderStateLike };
    nodeBuilderCache?: Map<number, NodeBuilderStateLike>;
  };
}
interface RenderObjectLike {
  material?: {
    name?: string; type?: string; uuid?: string; version?: number;
    customProgramCacheKey?: () => string;
  };
  initialCacheKey?: number;
}

function hash32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function codeOf(state: NodeBuilderStateLike): string {
  return `${String(state.vertexShader ?? '')}|${String(state.fragmentShader ?? '')}`;
}

function customOf(m: RenderObjectLike['material']): string {
  try { return String(m?.customProgramCacheKey?.() ?? '?'); } catch { return '?'; }
}

/** `?warmdbg=1`: log every NodeBuilderState cache miss with its key and WGSL hash. */
function installNodeBuildProbe(renderer: unknown): void {
  const nodes = (renderer as ProbeRendererLike)._nodes;
  const orig = nodes?.getForRender;
  if (!nodes || typeof orig !== 'function') return;
  const cache = nodes.nodeBuilderCache;
  const getData = nodes.get;
  nodes.getForRender = function (ro: unknown, useAsync = false): unknown {
    const key = (ro as RenderObjectLike).initialCacheKey;
    const cached = key !== undefined && cache?.has(key) === true;
    const data = getData ? getData.call(nodes, ro) : null;
    const had = cached || (data?.nodeBuilderState !== undefined);
    const t0 = performance.now();
    const res = orig.call(nodes, ro, useAsync);
    if (had || res === null || res === undefined) return res;
    const finish = (st: NodeBuilderStateLike): unknown => {
      const ms = performance.now() - t0;
      const m = (ro as RenderObjectLike).material;
      const code = codeOf(st);
      const line = `[gp] nbBuild ${useAsync ? 'async' : 'sync'} ${ms.toFixed(0)}ms `
        + `mat=${m?.name || m?.type || '?'} key=${key} custom=${customOf(m)} `
        + `mv=${m?.version ?? '?'} muid=${String(m?.uuid ?? '?').slice(0, 8)} `
        + `code=${hash32(code)}(${code.length})`;
      console.warn(line);
      return st;
    };
    if (res && typeof (res as { then?: unknown }).then === 'function') {
      return (res as Promise<NodeBuilderStateLike>).then(finish);
    }
    return finish(res as NodeBuilderStateLike);
  };
}

export class WarmCompileQueue {
  private readonly queue: WarmEntry[] = [];
  private busy = false;

  constructor(private readonly renderer: unknown, private readonly camera: THREE.Camera,
    private readonly scene: THREE.Scene) {
    if (typeof location !== 'undefined' && new URLSearchParams(pageSearch()).get('warmdbg') === '1') {
      installNodeBuildProbe(renderer);
    }
  }

  push(...meshes: THREE.Object3D[]): void {
    for (const mesh of meshes) this.queue.push({ mesh });
  }

  /** Put a target in front (a field mounts late and must warm before its first draw).
   *  `proxy` compiles a visible clone of the same geometry+material (same cache key
   *  for a plain Mesh) so a hidden field still precompiles its real draw state. */
  pushFront(mesh: THREE.Object3D, done?: () => void, proxy = false): void {
    this.queue.unshift({ mesh, ...(done ? { done } : {}), ...(proxy ? { proxy } : {}) });
  }

  /** Start the next compile only if none is in flight; the next waits one rAF. */
  pump(): void {
    if (this.busy || this.queue.length === 0) return;
    const r = this.renderer as CompilerLike | null;
    if (!r || typeof r.compileAsync !== 'function') {
      for (const e of this.queue) e.done?.();
      this.queue.length = 0;
      return;
    }
    this.busy = true;
    const entry = this.queue.shift()!;
    const compile = r.compileAsync.bind(r);
    void this.run(r, compile, entry).finally(() => {
      requestAnimationFrame(() => { this.busy = false; this.pump(); });
    });
  }

  private async run(r: CompilerLike, compile: CompilerLike['compileAsync'], entry: WarmEntry): Promise<void> {
    const mesh = entry.mesh;
    const t0 = performance.now();
    // Compile against the live main-scene target so the cache key and WGSL match
    // the draw that would otherwise compile synchronously on first sight. A hidden
    // plain Mesh is compiled through a visible clone with the same geometry+material
    // (Mesh cache keys ignore uuid; use the real object for InstancedMesh).
    const prev = typeof r.getRenderTarget === 'function' ? r.getRenderTarget() : null;
    const target = r.__sceneTarget;
    let compileTarget = mesh;
    if (entry.proxy) {
      const inst = (mesh as unknown as { isInstancedMesh?: boolean }).isInstancedMesh === true;
      if (!inst && typeof mesh.clone === 'function') {
        compileTarget = mesh.clone(false);
        compileTarget.visible = true;
      }
    }
    let ok = true;
    try {
      if (target && typeof r.setRenderTarget === 'function') r.setRenderTarget(target);
      const done = compile!(compileTarget, this.camera, this.scene);
      // the builds go on between frames: what those draw must not land in this target
      if (target && typeof r.setRenderTarget === 'function') r.setRenderTarget(prev ?? null);
      await done;
    } catch (e) { ok = false; console.warn('[gp] warm compile failed', e); }
    finally {
      entry.done?.();
    }
    if (!ok) return;
    const ms = performance.now() - t0;
    const what = describeWarmTarget(mesh);
    const m = (mesh as unknown as { material?: RenderObjectLike['material'] }).material;
    const keys = ` custom=${customOf(m)} mv=${m?.version ?? '?'} `
      + `muid=${String(m?.uuid ?? '?').slice(0, 8)}`;
    if (ms > 100) console.warn(`[gp] warm compile ${ms.toFixed(0)} ms SLOW ${what}${keys}`);
    else console.info(`[gp] warm compile ${ms.toFixed(0)} ms ${what}${keys}`);
  }
}
