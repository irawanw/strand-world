/* pool.test.ts - P1.3 acceptance: mock-worker request/response, priority
 * dispatch, key cancellation (queued + in-flight), transferables, dispose,
 * submit() never blocking (> 4 ms burst), and P2.1b's `$progress` routing: an
 * update reaches the submitter and never frees the slot early. */
import { describe, expect, it } from 'vitest';
import { CancelledError, WorkerPool, type WorkerLike } from './pool';
import { msBudget } from '../core/perfBudget.testUtil';

class MockWorker implements WorkerLike {
  readonly posted: { id: number; type: string; payload?: unknown }[] = [];
  readonly transferred: Transferable[][] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  terminated = false;

  postMessage(message: unknown, transfer?: Transferable[]): void {
    this.posted.push(message as (typeof this.posted)[number]);
    this.transferred.push(transfer ?? []);
  }
  respond(id: number, payload: unknown): void {
    this.onmessage?.({ data: { id, ok: true, payload } });
  }
  fail(id: number, message: string): void {
    this.onmessage?.({ data: { id, ok: false, message } });
  }
  terminate(): void {
    this.terminated = true;
  }
}

function makePool(size: number): { pool: WorkerPool<unknown>; workers: MockWorker[] } {
  const workers: MockWorker[] = [];
  const pool = new WorkerPool<unknown>(() => {
    const w = new MockWorker();
    workers.push(w);
    return w;
  }, size);
  return { pool, workers };
}

describe('WorkerPool', () => {
  it('resolves a request with the worker payload and transfers buffers', async () => {
    const { pool, workers } = makePool(1);
    const buf = new Float32Array(4);
    const p = pool.submit({ type: 'chunk:request', payload: { a: 1 }, transfer: [buf.buffer] });
    expect(workers[0]!.posted[0]).toEqual({ id: 1, type: 'chunk:request', payload: { a: 1 } });
    expect(workers[0]!.transferred[0]).toEqual([buf.buffer]);
    workers[0]!.respond(1, { ok: 42 });
    await expect(p).resolves.toEqual({ ok: 42 });
    pool.dispose();
  });

  it('routes $progress to its task without freeing the slot', async () => {
    const { pool, workers } = makePool(1);
    const w = workers[0]!;
    const seen: unknown[] = [];
    const first = pool.submit({
      type: 'macro:build',
      payload: { seed: 7 },
      onProgress: (v) => seen.push(v)
    });
    const second = pool.submit({ type: 'macro:build', payload: { seed: 8 } });
    // a bake update: reported, and the queued task must still wait
    w.onmessage?.({ data: { id: 1, type: '$progress', payload: { rowsDone: 32, n: 128 } } });
    w.onmessage?.({ data: { id: 1, type: '$progress', payload: { rowsDone: 64, n: 128 } } });
    expect(seen).toEqual([
      { rowsDone: 32, n: 128 },
      { rowsDone: 64, n: 128 }
    ]);
    expect(w.posted.map((m) => m.id)).toEqual([1]);
    // a progress message for an id nobody waits on (cancelled) is dropped
    w.onmessage?.({ data: { id: 99, type: '$progress', payload: null } });
    w.onmessage?.({ data: { id: 1, ok: true, payload: { ms: 1 } } });
    await expect(first).resolves.toEqual({ ms: 1 });
    expect(w.posted.map((m) => m.id)).toEqual([1, 2]);
    w.onmessage?.({ data: { id: 2, ok: true, payload: { ms: 2 } } });
    await expect(second).resolves.toEqual({ ms: 2 });
    pool.dispose();
  });

  it('rejects on worker failure', async () => {
    const { pool, workers } = makePool(1);
    const p = pool.submit({ type: 't', payload: null });
    workers[0]!.fail(1, 'boom');
    await expect(p).rejects.toThrow('boom');
    pool.dispose();
  });

  it('dispatches in ascending priority order', () => {
    const { pool, workers } = makePool(1);
    pool.submit({ type: 'first', payload: 5, priority: 5 });
    pool.submit({ type: 'near', payload: 3, priority: 1 });
    pool.submit({ type: 'mid', payload: 4, priority: 3 }).catch(() => {}); // disposed at end
    const w = workers[0]!;
    w.respond(w.posted[0]!.id, null); // frees the worker -> nearest queued runs
    expect(w.posted.map((m) => m.type)).toEqual(['first', 'near']);
    w.respond(w.posted[1]!.id, null);
    expect(w.posted.map((m) => m.type)).toEqual(['first', 'near', 'mid']);
    pool.dispose();
  });

  it('a newer task with the same key cancels the queued one', async () => {
    const { pool, workers } = makePool(1);
    const stale = pool.submit({ type: 'chunk', payload: 'old', key: 'a' });
    const staleHandled = expect(stale).rejects.toBeInstanceOf(CancelledError);
    pool.submit({ type: 'chunk', payload: 'new', key: 'a' });
    // id 1 dispatched, then its $cancel; id 2 must wait for the worker to free
    const w = workers[0]!;
    expect(w.posted).toHaveLength(2);
    expect(w.posted[1]).toEqual({ id: 1, type: '$cancel' });
    w.respond(1, 'old-resp'); // response for the cancelled id must be ignored
    await staleHandled;
    expect(w.posted[2]).toEqual({ id: 2, type: 'chunk', payload: 'new' });
    w.respond(2, 'new-resp');
    expect(pool.pending).toBe(0);
    pool.dispose();
  });

  it('cancelling an in-flight task posts $cancel and ignores its late response', async () => {
    const { pool, workers } = makePool(1);
    const p = pool.submit({ type: 'chunk', payload: 1, key: 'b' });
    const handled = expect(p).rejects.toBeInstanceOf(CancelledError);
    expect(pool.cancel('b')).toBe(1);
    const w = workers[0]!;
    expect(w.posted[1]).toEqual({ id: 1, type: '$cancel' });
    w.respond(1, 'late');
    await handled;
    // worker is free again: next submit dispatches immediately
    const p2 = pool.submit({ type: 'chunk', payload: 2 });
    expect(w.posted[2]).toBeDefined();
    w.respond(w.posted[2]!.id, 'ok');
    await expect(p2).resolves.toBe('ok');
    pool.dispose();
  });

  it('runs tasks in parallel across workers', () => {
    const { pool, workers } = makePool(3);
    pool.submit({ type: 't', payload: 1 }).catch(() => {}); // disposed below
    pool.submit({ type: 't', payload: 2 }).catch(() => {});
    pool.submit({ type: 't', payload: 3 }).catch(() => {});
    expect(workers[0]!.posted).toHaveLength(1);
    expect(workers[1]!.posted).toHaveLength(1);
    expect(workers[2]!.posted).toHaveLength(1);
    pool.dispose();
  });

  it('submit bursts never block: 200 queued submits < 4 ms', () => {
    const { pool, workers } = makePool(1);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) pool.submit({ type: 'chunk', payload: i, key: `k${i}` }).catch(() => {});
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(msBudget(4));
    expect(workers[0]!.posted).toHaveLength(1);
    expect(pool.pending).toBe(200);
    pool.dispose();
  });

  it('dispose rejects pending and terminates all workers', async () => {
    const { pool, workers } = makePool(2);
    const p = pool.submit({ type: 't', payload: 1 });
    pool.submit({ type: 't', payload: 2 }).catch(() => {});
    pool.dispose();
    await expect(p).rejects.toBeInstanceOf(CancelledError);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });
});
