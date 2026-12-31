/* grassPatchCache.test.ts - RP7 (user report, real=1 "grass popup in mid
 * distance 20m": two cams 2.3 m apart, "suddenly gone" / "popup").
 * The walk used to BREAK at the ring where the build budget ran out, so patches
 * already cached beyond that ring left `visible` until a later rebuild walked that
 * far again. Pinned here: a budget stop ends the BUILDING only - every cached
 * patch still in range is drawn. buildPatch / the colour scan are stubbed (the
 * walk, not the sampler, is under test). */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../world/scatter/grass', () => ({
  buildPatch: (_probe: unknown, _ix: number, _iz: number, _m: unknown, cfg: { gridN: number }) => ({
    a: new Float32Array(cfg.gridN * cfg.gridN * 4),
    b: new Float32Array(cfg.gridN * cfg.gridN * 4),
    baseY: 0, minY: 0, maxY: 1
  })
}));
vi.mock('./grassPatchStats', () => ({
  scanBlockColour: (_b: unknown, out: { max: number }) => { out.max = 1; }
}));

import type { GrassTuning } from '../../config/grass';
import type { GrassAtlas } from './grassAtlas';
import type { ChurnMeter } from './grassChurn';
import { GrassPatchCache, keyOf } from './grassPatchCache';
import { patchInRange } from './grassLayout';

const PATCH_M = 4;
const FAR_M = 24;

function rig(cfg: { patchBudgetMs: number; patchesPerFrame: number }) {
  let next = 0;
  const atlas = {
    blocks: 100000,
    inUse: () => next,
    allocate: () => next++,
    free: () => undefined,
    write: () => undefined
  } as unknown as GrassAtlas;
  const churn = {
    frontier: 0,
    count: { builds: 0, evictions: 0 },
    stop: { budget: 0, atlas: 0, allocate: 0 }
  } as unknown as ChurnMeter;
  const tuning = { patchM: PATCH_M, gridN: 5, testPatchM: 0, ...cfg } as unknown as GrassTuning;
  return { cache: new GrassPatchCache(tuning, {} as never, atlas, churn, undefined), tuning, churn };
}

const args = (camX: number, camZ: number) =>
  ({ camX, camZ, farM: FAR_M, walkMargin: 0, testCentre: null }) as never;

describe('GrassPatchCache.walk (RP7)', () => {
  it('a budget stop keeps every cached in-range patch in visible', () => {
    const r = rig({ patchBudgetMs: 1e9, patchesPerFrame: 1e9 });
    const means = new Float32Array(16);
    const w1 = r.cache.walk(args(0, 0), means);
    expect(w1.incomplete).toBe(false);
    const cachedKeys = new Set(r.cache.visible.map((p) => keyOf(p.ix, p.iz)));

    // move one patch east and make the budget run out after ONE new build
    (r.tuning as { patchBudgetMs: number }).patchBudgetMs = -1;
    (r.tuning as { patchesPerFrame: number }).patchesPerFrame = 1;
    const camX = PATCH_M;
    const w2 = r.cache.walk(args(camX, 0), means);
    expect(w2.incomplete).toBe(true);
    expect(w2.stopRing).toBeLessThan(Number.POSITIVE_INFINITY);

    const drawn = new Set(r.cache.visible.map((p) => keyOf(p.ix, p.iz)));
    let expected = 0;
    for (const k of cachedKeys) {
      const ix = Math.floor(k / 4194304) - 2097152;
      const iz = (k % 4194304) - 2097152;
      if (!patchInRange(ix, iz, PATCH_M, camX, 0, FAR_M, 0)) continue;
      expected++;
      expect(drawn.has(k)).toBe(true);
    }
    expect(expected).toBeGreaterThan(20);
    // nearest-first order is kept
    for (let i = 1; i < r.cache.visible.length; i++)
      expect(r.cache.visible[i]!.dist2).toBeGreaterThanOrEqual(r.cache.visible[i - 1]!.dist2);
  });
});
