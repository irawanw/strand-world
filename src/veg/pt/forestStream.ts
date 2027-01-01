/* forestStream.ts - plants the forest around the player, square by square, for ever.
 * Purpose: ask workers for the 2 km squares (world/scatter/treeBlocks.ts) within reach, put them into the
 *   ForestField, let go of the ones left behind.
 * Inputs: the ground (DemSource; its windows are passed on to the workers), the site rule's inputs, the player.
 * Outputs: openForest -> ForestStream { field, update, dispose }.
 * Invariants: a square planted before the fine ground window reached it is made again once it has, so trees
 *   stand on the ground the player will walk. New squares lie at the edge of reach and grow in. When the
 *   arrays are full the reach shrinks; a square is never cut.
 * How to change safely: numbers are in FOREST_STREAM_V1 (config/forestStream.ts); reach + slack must stay under
 *   half the canopy map (config/rockSkin.ts). */
import { FOREST_STREAM_V1 as K } from '../../config/forestStream';
import { ForestField, slotsFor } from '../../render/scatter/forestField';
import { followGround, makeDemSet } from '../../workers/demChannel';
import type { TreeBlockAsk } from '../../workers/treeBlockJob';
import type { DemSource } from '../../world/dem/demMap';
import { woodMapBytes } from '../../world/dem/woodMapUrl';
import { fineCovers, type Centre } from '../../world/earth/groundWindow';
import { groveNow } from '../../world/grove';
import { BLOCK_M, blockDistance, blocksAround, type TreeBlock } from '../../world/scatter/treeBlocks';
import { spawnPtWorker } from './ptBuild';

interface Reply { id: number; block?: TreeBlock; at?: Centre | null; ms?: number; error?: string }
interface Hand { worker: Worker; busy: boolean }
export type ForestAsk = Omit<TreeBlockAsk, 'bx' | 'bz' | 'grove'>;
export interface ForestStream { readonly field: ForestField; update(x: number, z: number, dt: number): void; dispose(): void }

export async function openForest(ask: ForestAsk, dem: DemSource | null, x: number, z: number): Promise<ForestStream> {
  const t0 = performance.now(), wood = dem ? await woodMapBytes() : null;
  const field = new ForestField(K.trees, slotsFor(K.reachM + K.slackM));
  const hands: Hand[] = [];
  const spawn = (): Hand => {
    const h = { worker: spawnPtWorker(), busy: false };
    if (dem) h.worker.postMessage(makeDemSet(dem.bytes));
    if (wood) h.worker.postMessage({ kind: 'woodMap', wood });
    hands.push(h);
    return h;
  };
  const threads = Math.max(1, Math.min(K.bootWorkers, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
  for (let i = 0; i < threads; i++) spawn();

  /** Whether the fine ground ruled the whole square when it was made. */
  const onFine = new Map<string, boolean>(), asked = new Set<string>();
  const covers = (at: Centre | null | undefined, bx: number, bz: number): boolean => !at || fineCovers(at, bx * BLOCK_M, bz * BLOCK_M, BLOCK_M);
  let reach: number = K.reachM, px = x, pz = z, planX = Infinity, planZ = Infinity, stale = true, tick = 0, seq = 0;
  let todo: Array<{ bx: number; bz: number }> = [];

  function plan(): void {
    planX = px; planZ = pz; stale = false;
    for (const b of field.list()) if (blockDistance(b.bx, b.bz, px, pz) > reach + K.slackM) {
      field.remove(b.bx, b.bz); onFine.delete(`${b.bx},${b.bz}`);
    }
    if (reach < K.reachM && field.size < 0.7 * field.cap) reach = K.reachM;
    todo = blocksAround(px, pz, reach).filter(({ bx, bz }) => {
      const k = `${bx},${bz}`;
      return !asked.has(k) && (!onFine.has(k) || (!onFine.get(k) && covers(dem?.map.at, bx, bz)));
    });
    field.settled = todo.length === 0 && asked.size === 0;
  }

  function plant(b: TreeBlock, at: Centre | null | undefined, grow: boolean): void {
    const k = `${b.bx},${b.bz}`, again = field.has(b.bx, b.bz);
    if (field.add(b, grow && !again)) { onFine.set(k, covers(at, b.bx, b.bz)); return; }
    onFine.delete(k);
    reach = Math.max(K.minReachM, blockDistance(b.bx, b.bz, px, pz) - 1);
    console.warn(`[forest] ${field.size} trees fill the arrays; planting to ${reach.toFixed(0)} m`);
  }

  function give(h: Hand, grow: boolean, done: () => void): boolean {
    const b = todo.shift();
    if (!b) return false;
    const k = `${b.bx},${b.bz}`;
    asked.add(k); h.busy = true;
    const end = (): void => { asked.delete(k); h.busy = false; stale = true; done(); };
    h.worker.onmessage = (e: MessageEvent) => {
      const r = e.data as Reply;
      if (r.block) plant(r.block, r.at, grow);
      else { console.warn(`[forest] square ${k} failed: ${r.error}`); onFine.set(k, true); }
      end();
    };
    h.worker.onerror = (e) => { console.warn(`[forest] square ${k} failed: ${e.message}`); onFine.set(k, true); end(); };
    h.worker.postMessage({ kind: 'treeBlock', id: ++seq, ...ask, grove: groveNow(), ...b });
    return true;
  }

  plan();
  await new Promise<void>((ok) => {
    const next = (h: Hand): void => { if (!give(h, false, () => next(h)) && asked.size === 0) ok(); };
    for (const h of [...hands]) next(h);
  });
  for (const h of hands.splice(K.walkWorkers)) h.worker.terminate();
  const off = followGround(dem, (msg) => { for (const h of hands) h.worker.postMessage(msg); stale = true; });
  console.info(`[forest] ${field.size} trees in ${field.list().length} squares within ${reach.toFixed(0)} m, `
    + `${(performance.now() - t0).toFixed(0)} ms, ${threads} workers`);

  return {
    field,
    update(ex, ez, dt) {
      px = ex; pz = ez;
      // growing squares are far off: a few steps a second look the same and spare the culler
      if ((tick += dt) > K.growStepS) { field.grow(tick); tick = 0; }
      if (stale || Math.hypot(px - planX, pz - planZ) > K.planMoveM) plan();
      if (todo.length > 0) for (const h of hands) if (!h.busy) give(h, true, () => undefined);
    },
    dispose() {
      off();
      for (const h of hands) h.worker.terminate();
      for (const b of field.list()) field.remove(b.bx, b.bz);
    }
  };
}
