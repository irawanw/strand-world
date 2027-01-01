/* demChannel.ts - the one wire message that hands a worker the real elevation
 * window (the DEM, TERRAIN_GUIDE 7).
 *
 * Purpose: the 2 MB survey grid must reach the terrain, field and macro workers
 * exactly once each, before any task, and it must NOT ride along in every task
 * payload (a structured clone of 2 MB per chunk request would dominate the
 * bake). So the pools post it as a bootstrap message when the worker is created
 * (see pool.ts `WorkerPool` constructor) and each worker decodes it once.
 *
 * Inputs: the raw SDEM bytes (v2 stores Int16 decimetres; the decoder checks the
 * version and the unit field). The main thread fetched them; postMessage copies.
 * Outputs: `makeDemSet(bytes)`, `followGround`, `giveGround` for the main thread, `isDemSet(msg)`, `withGround` for a worker.
 *
 * Invariants: the message carries no task id and gets no reply - it is a one-way
 * control message like `$cancel`; `type` is the constant `dem:set`, listed in
 * docs/ARCHITECTURE.md "Worker messages". A worker that never receives it keeps
 * `dem = null` and produces the pure procedural field, which is what every
 * pre-T1 test pins.
 *
 * How to change safely: the decoder lives in world/dem/demMap.ts (pure, no I/O);
 * do not fetch here - workers get bytes, never URLs, so vitest can hand them a
 * synthetic grid. */

import type { DemMap, DemSource } from '../world/dem/demMap';
import { decodeGround } from '../world/earth/groundWindow';

export const DEM_SET = 'dem:set';

export interface DemSetMessage {
  id: number;
  type: typeof DEM_SET;
  payload: { bytes: ArrayBuffer | Blob };
}

/** Main-thread side: the bootstrap message for one worker. */
export function makeDemSet(bytes: ArrayBuffer | Blob): DemSetMessage {
  return { id: 0, type: DEM_SET, payload: { bytes } };
}

/** Worker side: is this incoming message the window? */
export function isDemSet(msg: { type?: unknown }): msg is DemSetMessage {
  return msg.type === DEM_SET;
}

/** Pause between two workers of one pool, ms: reading a window takes each of them a good part of a second. */
export const DECODE_GAP_MS = 250;

/** Main-thread side: send `post` every window the ground slides to after this one. Returns how to stop. */
export function followGround(dem: DemSource | null | undefined, post: (msg: DemSetMessage) => void): () => void {
  return dem?.onSlide?.((bytes) => post(makeDemSet(bytes))) ?? (() => undefined);
}

/** Main-thread side: a worker of its own (not in a pool) gets the present window and every later one. */
export function giveGround(dem: DemSource | null | undefined, worker: { postMessage(m: DemSetMessage): void }): () => void {
  if (!dem) return () => undefined;
  worker.postMessage(makeDemSet(dem.bytes));
  return followGround(dem, (m) => worker.postMessage(m));
}

/** Worker side: a message handler that installs windows itself and hands on the rest, in order: what was
 * posted after a window waits until that window has been read. */
export function withGround(handle: (msg: unknown, dem: DemMap | null) => void, onSet: () => void = () => undefined):
  (ev: MessageEvent) => void {
  let dem: DemMap | null = null, reading: Promise<void> | null = null;
  const install = (bytes: ArrayBuffer): void => { dem = decodeGround(bytes); onSet(); };
  return (ev) => {
    const msg = ev.data as { type?: unknown };
    const run = (): void | Promise<void> => {
      if (!isDemSet(msg)) return handle(msg, dem);
      const b = msg.payload.bytes;
      return b instanceof ArrayBuffer ? install(b) : b.arrayBuffer().then(install);
    };
    if (!reading) { const p = run(); if (!p) return; reading = p; }
    else reading = reading.then(run);
    const last: Promise<void> = reading = reading.catch((e: unknown) => console.error('ground window', e));
    void last.then(() => { if (reading === last) reading = null; });
  };
}
