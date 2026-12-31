/* frameProfile.ts - opt-in per-system frame timing (`?prof=1`).
 *
 * Purpose: the CPU profile says WHERE the time goes across a whole run; it
 * cannot say which frame cost 300 ms and who paid for it (
 * p99 279-355 ms at a camera that is not moving). This wraps the frame in
 * named segments - one per system's `update()`, plus the render halves - and
 * records any frame at or above `slowMs` with its full per-segment split. The
 * slowest few survive for `__STRAND.info().slowFrames`.
 *
 * Inputs: `config.prof` / `config.profSlowMs`, and the frame's segments, which
 * App opens with `beginFrame()`/`seg(name)` and closes with `endFrame()`.
 * Outputs: `slowest()` (worst first) and one `console.warn` per recorded frame,
 * so the shot harness's console capture names the slow frames too.
 *
 * Invariants: when disabled every method is a single boolean test with no clock
 * read, so shipping builds pay nothing. While enabled the cost is one
 * `performance.now()` per segment (a frame has ~40). A record is built only on
 * a frame that is actually slow, so the steady path allocates nothing.
 *
 * How to change safely: segment names are the strings App passes, in call
 * order; adding one is free, renaming one changes what an old saved profile
 * means. Keep `endFrame()` paired with `beginFrame()` in the same callback
 * chain, or the totals will span two frames. */

export interface FrameSplit {
  /** frames seen before this one (0-based) */
  frame: number;
  /** wall time from `beginFrame()` to `endFrame()` */
  totalMs: number;
  /** segment name -> ms (a name used twice in one frame is summed) */
  segments: Record<string, number>;
  /** the three most expensive segments as `name=ms`, worst first */
  top: string[];
}

export interface FrameProfile {
  readonly enabled: boolean;
  /** open a frame: call once per frame, before the first segment */
  beginFrame(): void;
  /** the previous segment ended; one called `name` starts */
  seg(name: string): void;
  /** close the frame: it is recorded when it cost >= `slowMs` */
  endFrame(): void;
  /** the recorded frames, worst first */
  slowest(): FrameSplit[];
  /** the previous frame's segment sums (available for every frame, not just slow ones) */
  lastSegments(): Record<string, number>;
  /** forget every recorded frame. A pose change calls this: `slowFrames` is what a
   * harness reads to name the segment that owns a pose's worst frame, and a list
   * that keeps boot's first frame (program compiles, the sea's first bake) reports
   * the same frame for every pose after it. */
  clear(): void;
}

/** the disabled singleton: no clock reads, no arrays */
const OFF: FrameProfile = {
  enabled: false,
  beginFrame() {},
  seg() {},
  endFrame() {},
  slowest: () => [],
  lastSegments: () => ({}),
  clear() {}
};

/** Build one slow-frame record (the worst `keep` survive) and warn: loud on
 * purpose, the shot harness keeps console output, so a hitch shows up in
 * report.json next to the frame it belongs to. */
function recordSlow(
  records: FrameSplit[],
  keep: number,
  frame: number,
  totalMs: number,
  slowMs: number,
  idx: Map<string, number>,
  sums: number[]
): void {
  const segments: Record<string, number> = {};
  const pairs: [string, number][] = [];
  for (const [name, i] of idx) {
    const v = sums[i]!;
    segments[name] = Math.round(v * 100) / 100;
    pairs.push([name, v]);
  }
  pairs.sort((a, b) => b[1] - a[1]);
  const top = pairs
    .slice(0, 3)
    .map(([name, v]) => `${name}=${v.toFixed(1)}`);
  records.push({ frame, totalMs: Math.round(totalMs * 100) / 100, segments, top });
  records.sort((a, b) => b.totalMs - a.totalMs);
  if (records.length > keep) records.length = keep;
  console.warn(
    `slow frame ${frame}: ${totalMs.toFixed(1)} ms (>= ${slowMs}) ${top.join(' ')}`
  );
}

export function createFrameProfile(
  enabled: boolean,
  slowMs: number,
  keep = 5,
  maxSegments = 128
): FrameProfile {
  if (!enabled) return OFF;
  const idx = new Map<string, number>();
  let sums: number[] = [];
  let frame = 0;
  let frameStart = 0;
  let mark = 0;
  let pending = '';
  let lastSeg: Record<string, number> = {};
  const records: FrameSplit[] = [];

  /** add the time since the last mark to the pending segment */
  const flush = (now: number): void => {
    if (pending === '') return;
    const d = now - mark;
    mark = now;
    const at = idx.get(pending);
    if (at === undefined) {
      if (sums.length < maxSegments) {
        idx.set(pending, sums.length);
        sums.push(d);
      }
    } else sums[at]! += d;
  };

  return {
    enabled: true,
    beginFrame() {
      frame++;
      idx.clear();
      sums = [];
      pending = '';
      const now = performance.now();
      frameStart = now;
      mark = now;
    },
    seg(name) {
      flush(performance.now());
      pending = name;
    },
    endFrame() {
      const now = performance.now();
      flush(now);
      const totalMs = now - frameStart;
      pending = '';
      lastSeg = {};
      for (const [name, i] of idx) lastSeg[name] = Math.round(sums[i]! * 100) / 100;
      if (totalMs >= slowMs) recordSlow(records, keep, frame, totalMs, slowMs, idx, sums);
    },
    slowest: () => records.slice(),
    lastSegments: () => lastSeg,
    clear() {
      records.length = 0;
    }
  };
}
