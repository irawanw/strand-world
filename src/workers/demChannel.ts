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
 * Outputs: `makeDemSet(bytes)` for the main thread, `isDemSet(msg)` for a worker.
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

export const DEM_SET = 'dem:set';

export interface DemSetMessage {
  id: number;
  type: typeof DEM_SET;
  payload: { bytes: ArrayBuffer };
}

/** Main-thread side: the bootstrap message for one worker. */
export function makeDemSet(bytes: ArrayBuffer): DemSetMessage {
  return { id: 0, type: DEM_SET, payload: { bytes } };
}

/** Worker side: is this incoming message the window? */
export function isDemSet(msg: { type?: unknown }): msg is DemSetMessage {
  return msg.type === DEM_SET;
}
