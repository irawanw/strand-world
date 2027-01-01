/* siteWorker.ts - a pt worker that answers with plant sites, standing on the present ground.
 * Purpose: the one way grass tufts and ground plants open their worker, and how they learn that better ground came.
 * Inputs: the ground, a reply handler; a tile's key and the window it was made on.
 * Outputs: openSiteWorker, RoughTiles. Invariants: every later ground window reaches the worker before the asks
 *   that follow. A tile made where only the wide window reached is made again once the fine one covers it (only
 *   a jump or a slow network puts a plant there: the fine window runs far ahead of a player).
 * How to change safely: requests and replies are pt.worker.ts groundSites. */
import type { DemSource } from '../world/dem/demMap';
import { fineCovers, type Centre } from '../world/earth/groundWindow';
import { giveGround } from './demChannel';

export interface SiteReply { kind?: string; id?: number; records?: ArrayBuffer; at?: Centre; error?: string }

export function openSiteWorker(dem: DemSource | null | undefined, onReply: (r: SiteReply) => void): Worker {
  const worker = new Worker(new URL('./pt.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent) => onReply(e.data as SiteReply);
  const off = giveGround(dem, worker), end = worker.terminate.bind(worker);
  worker.terminate = () => { off(); end(); };
  return worker;
}

/** Which tiles (`k:j`, `tileM` wide) stand on coarse ground. Make it after openSiteWorker: windows arrive in that order. */
export class RoughTiles {
  private readonly rough = new Set<string>();
  /** Stop following the ground: call it when the tiles go. */
  readonly dispose: () => void;

  /** @param replan called when some of them can be made better: list the wanted tiles again */
  constructor(private readonly dem: DemSource | null | undefined, private readonly tileM: number, private readonly replan: () => void) {
    this.dispose = dem?.onSlide?.(() => { if ([...this.rough].some((k) => this.wants(k))) replan(); }) ?? (() => undefined);
  }

  /** A tile made on window `at` landed. */
  landed(key: string, at: Centre | undefined): void {
    if (this.covered(key, at)) { this.rough.delete(key); return; }
    this.rough.add(key);
    if (this.wants(key)) this.replan();
  }

  /** The tile stands on coarse ground and the fine one is here now. */
  wants(key: string): boolean { return this.rough.has(key) && this.covered(key, this.dem?.map.at); }

  private covered(key: string, at: Centre | undefined): boolean {
    const [k, j] = key.split(':').map(Number) as [number, number];
    return !at || fineCovers(at, k * this.tileM, j * this.tileM, this.tileM);
  }
}
