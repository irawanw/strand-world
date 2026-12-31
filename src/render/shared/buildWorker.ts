/* buildWorker.ts - OAK4 Step B2: the Web Worker that runs the pure data stage off the main
 * thread. The main thread stays responsive (and can show the game world) while a tree grows.
 * Input: { id, profile, seed, years? }. Output: { id, out: TreeData }. Every typed array in
 * `out` is transferred (never copied) via transferables(). Errors are posted back with the id so
 * the caller can reject only that request, not kill the worker.
 * How to change safely: keep the message shape in sync with requestTreeData() in treeCache.ts;
 * bump BUILD_VERSION if the data stage changes so stale cached results are rejected. */
import { buildTreeData, transferables } from './buildData';
import type { TreeData } from './buildData';
import type { TreeProfile } from '../../config/trees/profile';

export interface BuildRequest { id: number; profile: TreeProfile; seed: number; years?: number }
export type BuildResponse = { id: number; out: TreeData } | { id: number; error: string };

self.onmessage = (e: MessageEvent<BuildRequest>): void => {
  const { id, profile, seed, years } = e.data;
  try {
    const out = buildTreeData(profile, seed, years);
    (self as unknown as Worker).postMessage({ id, out } satisfies BuildResponse, transferables(out));
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: String(err) } satisfies BuildResponse);
  }
};
