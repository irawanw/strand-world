/* vegRemote.ts - the one-call adapter between a scatter system and the veg
 * placement worker (CPU1.4,: "move placement sampling to a
 * terrain worker"). The system gives a lazy `VegInit` (it can only know the
 * variant count/sizes after its assets land); the adapter turns cell requests
 * into pool tasks and lands the replies on the cell stream.
 *
 * Every request re-reads `init()`; the worker accepts it idempotently, so the
 * FIRST request of a kind freezes that kind's SCATTER_V1 values for the session
 * (the lil-gui edits the object in place on main - worker-generated cells keep
 * the values from their first request; cached cells on main have always had the
 * same "generated once" property, and no shot/bench edits the scatter GUI).
 *
 * Failure policy: a rejected task (worker died / threw) requeues those cells,
 * and the next plan regenerates them synchronously on main - placement can be
 * slow, never missing. */
import { tileProfile } from '../../debug/tileProfile';
import type { WorkerPool } from '../../workers/pool';
import type { CancelledError } from '../../workers/pool';
import type { CellStream } from './cellStream';
import type { VegCellsResult, VegInit } from '../../workers/vegJob';

export type VegPool = WorkerPool<VegCellsResult>;

/** Build the `remoteGen` callback for one kind. */
export function createVegRemote(
  pool: VegPool,
  stream: CellStream,
  init: () => VegInit
): (keys: Int32Array) => void {
  return (keys) => {
    const i = init();
    pool
      .submit({ type: 'veg:cells', payload: { init: i, kind: i.kind, keys } })
      .then((res) => {
        const t0 = tileProfile.enabled ? performance.now() : 0;
        stream.ingest(res.keys, res.offsets, res.data);
        if (tileProfile.enabled) tileProfile.add('veg.adopt', performance.now() - t0);
      })
      .catch((e: CancelledError | Error) => {
        // A cancel means the pool was disposed at teardown - nothing to requeue.
        if (e?.name !== 'CancelledError') stream.requeue(keys);
      });
  };
}
