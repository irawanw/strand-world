/* workerHost.ts - the dem:set bootstrap and reply envelope every worker repeats.
 * Purpose: a worker file should be only its job call. This module owns the one
 * wire protocol in docs/ARCHITECTURE.md "Worker messages": the one-way
 * `dem:set` window (demChannel.ts), the `{ id, type, payload }` dispatch, and
 * the `{ id, ok, payload|message }` reply (plus `$progress` for row bands).
 * Inputs: `startWorker({ type, onDemSet?, run })`; `run` gets the decoded
 * `DemMap | null` and must send exactly one reply per id.
 * Outputs: `reply` / `fail` / `progress` post to the main thread. Transfer
 * lists are passed through untouched, so buffers are moved, never copied.
 * Invariants: the DEM is decoded once per worker and kept across jobs; a
 * `dem:set` never gets a reply; any other message type is ignored. `run` must
 * not throw - use `fail` for an expected error (a thrown error would leave the
 * pool slot occupied).
 * How to change safely: keep this envelope in sync with pool.ts; workers must
 * never import three.js or DOM APIs beyond the worker globals. */
import { decodeDem, type DemMap } from '../world/dem/demMap';
import { isDemSet } from './demChannel';

export interface Incoming {
  id: number;
  type: string;
  payload?: unknown;
}

export interface WorkerHost {
  /** The one job type this worker answers, e.g. `field:bake`. */
  type: string;
  /** Drop cached job state after a new DEM window arrives. */
  onDemSet?: () => void;
  /** Run one job and reply. `dem` is null until the window is installed. */
  run(msg: Incoming, dem: DemMap | null): void;
}

/** One postMessage; the transfer list moves buffers instead of copying them. */
function send(message: object, transfer: Transferable[] = []): void {
  (self as unknown as Worker).postMessage(message, transfer);
}

/** One successful response; `transfer` lists the buffers to move. */
export function reply(id: number, payload: unknown, transfer: Transferable[] = []): void {
  send({ id, ok: true, payload }, transfer);
}

/** One failed response (the pool frees the slot and rejects the task). */
export function fail(id: number, message: string): void {
  send({ id, ok: false, message });
}

/** A `$progress` update; the final response is still `reply`. */
export function progress(id: number, payload: unknown): void {
  send({ id, type: '$progress', payload });
}

/** Install the message handler for one job type. */
export function startWorker(host: WorkerHost): void {
  let dem: DemMap | null = null;
  self.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as Incoming;
    if (isDemSet(msg)) {
      dem = decodeDem(msg.payload.bytes);
      host.onDemSet?.();
      return;
    }
    if (msg.type !== host.type) return;
    host.run(msg, dem);
  };
}
