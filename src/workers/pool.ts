/* pool.ts - generic worker pool: request/response by id, transferables,
 * cancellation of superseded requests by key, distance-priority dispatch.
 * Purpose: terrain chunks are requested per frame while the camera moves;
 * most requests go stale before a worker even starts them. The pool keeps
 * the main-thread side O(log n) and never blocks: submit() only pushes to a
 * sorted queue, all work happens on worker threads.
 * Wire protocol (this file defines both ends):
 *   main→worker  { id, type, payload }  and  { id, type: '$cancel' }
 *   worker→main  { id, ok: true, payload } | { id, ok: false, message }
 *   worker→main  { id, type: '$progress', payload } — any number of times,
 *                always before that id's response; it does not free the slot
 * A worker MUST respond to every id it receives (even aborted ones); the
 * pool drops responses for cancelled ids and frees the slot.
 * Invariants: one id in flight at most once; cancelled promises reject with
 * CancelledError and are never resolved later; dispatch order is ascending
 * priority (lower first — use distance in metres).
 * How to change safely: keep the envelope stable; both terrain.worker.ts and
 * mock workers in tests speak it. */

import { tileProfile } from '../debug/tileProfile';

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  terminate(): void;
}

export interface TaskSpec<TReq, TProgress = unknown> {
  type: string;
  payload: TReq;
  /** Dedupe/cancel key (chunk key `l.x.y`): a new task cancels the pending one. */
  key?: string;
  /** Lower dispatches first; use distance to the camera in metres. */
  priority?: number;
  transfer?: Transferable[];
  /** Called for each worker `$progress` message while this task holds a slot
   * (the macro-map bake uses it to drive the loading screen). */
  onProgress?: ((payload: TProgress) => void) | undefined;
}

export class CancelledError extends Error {
  constructor(key: string) {
    super(`worker task cancelled: ${key}`);
    this.name = 'CancelledError';
  }
}

export function isCancelled(err: unknown): boolean {
  return err instanceof CancelledError;
}

interface Queued<TRes, TProgress = unknown> {
  id: number;
  spec: TaskSpec<unknown, TProgress>;
  resolve: (v: TRes) => void;
  reject: (e: Error) => void;
  onProgress?: ((payload: TProgress) => void) | undefined;
}

interface Slot<R, P> {
  worker: WorkerLike;
  active: Queued<R, P> | null;
}

export class WorkerPool<TRes = unknown, TProgress = unknown> {
  private readonly slots: Slot<TRes, TProgress>[] = [];
  private queue: Queued<TRes, TProgress>[] = [];
  private byId = new Map<number, Queued<TRes, TProgress>>();
  private byKey = new Map<string, Queued<TRes, TProgress>>();
  private nextId = 1;
  private disposed = false;

  constructor(factory: () => WorkerLike, size: number, bootstrap: unknown = null) {
    for (let i = 0; i < size; i++) {
      const worker = factory();
      const slot: Slot<TRes, TProgress> = { worker, active: null };
      const wi = i;
      // One message before anything else ever reaches the worker (the DEM:
      // `dem:set`, the elevation window). Workers handle messages in order, so
      // any task submitted later sees the decoded window.
      if (bootstrap !== null) worker.postMessage(bootstrap);
      slot.worker.onmessage = (ev) => this.onMessage(slot, ev.data);
      slot.worker.onerror = () => this.onSlotError(slot, wi);
      this.slots.push(slot);
    }
  }

  /** One control message to every worker, `gapMs` apart so they do not all pay for it at once. */
  broadcast(message: unknown, gapMs = 0): void {
    this.slots.forEach((s, k) => {
      if (k === 0 || gapMs <= 0) s.worker.postMessage(message);
      else setTimeout(() => { if (!this.disposed) s.worker.postMessage(message); }, k * gapMs);
    });
  }

  /** Enqueue a request; resolves with the worker payload. Never blocks. */
  submit(task: TaskSpec<unknown, TProgress>): Promise<TRes> {
    if (this.disposed) return Promise.reject(new Error('pool disposed'));
    if (task.key !== undefined) this.cancel(task.key);
    const { promise, resolve, reject } = Promise.withResolvers<TRes>();
    const q: Queued<TRes, TProgress> = {
      id: this.nextId++,
      spec: task,
      resolve,
      reject,
      onProgress: task.onProgress
    };
    this.byId.set(q.id, q);
    if (task.key !== undefined) this.byKey.set(task.key, q);
    // insertion sort by priority (queues stay short; stale keys cancel out)
    const p = task.priority ?? 0;
    let i = this.queue.length;
    while (i > 0 && (this.queue[i - 1]!.spec.priority ?? 0) > p) i--;
    this.queue.splice(i, 0, q);
    this.pump();
    return promise;
  }

  /** Cancel queued or in-flight tasks with this key. Returns how many. */
  cancel(key: string): number {
    const q = this.byKey.get(key);
    if (!q) return 0;
    this.byKey.delete(key);
    this.byId.delete(q.id);
    const qi = this.queue.indexOf(q);
    if (qi >= 0) {
      this.queue.splice(qi, 1);
    } else {
      for (const slot of this.slots) {
        if (slot.active === q) {
          slot.worker.postMessage({ id: q.id, type: '$cancel' });
          break;
        }
      }
    }
    q.reject(new CancelledError(key));
    return 1;
  }

  get pending(): number {
    return this.byId.size;
  }

  /** Worker threads the pool owns (0 while disposed). */
  get slotCount(): number {
    return this.slots.length;
  }

  /** Requests handed to a worker, and responses handled (the stream-rate probe: a pool
   * whose `dispatched` grows but `completed` stalls has stuck worker slots). */
  dispatched = 0;
  completed = 0;

  dispose(): void {
    this.disposed = true;
    for (const q of this.byId.values()) q.reject(new CancelledError('disposed'));
    this.byId.clear();
    this.byKey.clear();
    this.queue = [];
    for (const slot of this.slots) slot.worker.terminate();
    this.slots.length = 0;
  }

  private pump(): void {
    while (this.queue.length > 0) {
      const slot = this.slots.find((s) => s.active === null);
      if (!slot) return;
      const q = this.queue.shift()!;
      if (!this.byId.has(q.id)) continue; // cancelled while queued
      slot.active = q;
      this.dispatched++;
      slot.worker.postMessage(
        { id: q.id, type: q.spec.type, payload: q.spec.payload },
        q.spec.transfer ?? []
      );
    }
  }

  private onMessage(slot: Slot<TRes, TProgress>, data: unknown): void {
    const tp0 = tileProfile.enabled ? performance.now() : 0;
    const msg = data as {
      id: number;
      ok: boolean;
      type?: string;
      payload?: unknown;
      message?: string;
    };
    const q = this.byId.get(msg.id);
    // `$progress` is an update while the task still runs: report it and keep
    // the slot busy, otherwise a long bake would let a second task share it.
    if (msg.type === '$progress') {
      // The one unchecked point: the wire payload is structurally typed as
      // unknown here, TProgress is the caller's contract with its own worker.
      (q?.onProgress as ((payload: unknown) => void) | undefined)?.(msg.payload);
      return;
    }
    slot.active = null;
    this.completed++;
    if (q) {
      this.byId.delete(q.id);
      if (q.spec.key !== undefined && this.byKey.get(q.spec.key) === q) this.byKey.delete(q.spec.key);
      if (msg.ok) q.resolve(msg.payload as TRes);
      else q.reject(new Error(msg.message ?? 'worker error'));
    }
    if (tileProfile.enabled) {
      const resolved = performance.now();
      tileProfile.add('pool.resolve', resolved - tp0);
      this.pump();
      tileProfile.add('pool.onmessage', performance.now() - tp0);
    } else this.pump();
  }

  private onSlotError(slot: Slot<TRes, TProgress>, index: number): void {
    console.error(`worker ${index} errored`);
    const q = slot.active;
    slot.active = null;
    if (q) {
      this.byId.delete(q.id);
      if (q.spec.key !== undefined) this.byKey.delete(q.spec.key);
      q.reject(new Error('worker error'));
    }
    this.pump();
  }
}
/** DOM `Worker` → `WorkerLike` (the property types differ structurally:
 * `onmessage` is an event-handler property on the DOM side). Lives here so
 * every pool shares one adapter; the Worker constructor itself stays in the
 * `*Pool.ts` browser glue. */
export class WorkerAdapter implements WorkerLike {
  private readonly w: Worker;

  constructor(w: Worker) {
    this.w = w;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.w.postMessage(message, transfer ?? []);
  }

  set onmessage(h: ((event: { data: unknown }) => void) | null) {
    this.w.onmessage = h as ((event: MessageEvent) => void) | null;
  }

  get onmessage(): ((event: { data: unknown }) => void) | null {
    return null;
  }

  set onerror(h: ((event: unknown) => void) | null) {
    this.w.onerror = h ? () => h(undefined) : null;
  }

  get onerror(): ((event: unknown) => void) | null {
    return null;
  }

  terminate(): void {
    this.w.terminate();
  }
}
