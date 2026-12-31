/* tileProfile.ts - R3c opt-in per-tile CPU split (`?prof=1` only).
 *
 * Purpose: the Chrome trace showed 74-112 ms hitches with terrain.worker results
 * inside them, but not WHICH part of the result path paid. This records a tiny
 * labelled stopwatch around the four main-thread steps a streamed tile takes:
 * pool onmessage, the terrain result callback, applyChunk's texture/uniform
 * phases, and veg cell adoption. One record per tile, no record when disabled.
 *
 * Inputs: `add(kind, ms)` from the four call sites below. Outputs: `report()`
 * with count/p50/max/total per kind, read by `__STRAND.tileProfile()`.
 * Invariants: when disabled every call is one boolean test with no clock read;
 * nothing here changes behaviour, pixels or the default build.
 * How to change safely: add a kind name at the call site, never change the ones
 * already recorded without updating the saved R3c table. */
export interface TileKindReport {
  kind: string;
  count: number;
  p50Ms: number;
  maxMs: number;
  totalMs: number;
}

const MAX = 8192;

class TileProfile {
  enabled = false;
  private readonly rows: Array<{ kind: string; ms: number }> = [];

  add(kind: string, ms: number): void {
    if (this.enabled && this.rows.length < MAX) this.rows.push({ kind, ms });
  }

  reset(): void { this.rows.length = 0; }

  report(): TileKindReport[] {
    const byKind = new Map<string, number[]>();
    for (const r of this.rows) {
      const a = byKind.get(r.kind) ?? [];
      a.push(r.ms);
      byKind.set(r.kind, a);
    }
    return [...byKind].map(([kind, a]) => {
      a.sort((x, y) => x - y);
      return { kind, count: a.length, p50Ms: a[Math.floor(a.length / 2)]!,
        maxMs: a[a.length - 1]!, totalMs: a.reduce((s, v) => s + v, 0) };
    }).sort((a, b) => b.totalMs - a.totalMs);
  }
}

export const tileProfile = new TileProfile();
