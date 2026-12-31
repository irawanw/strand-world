/* benchTelemetry.mjs — the per-run info() snapshot for a bench row.
 * Purpose: gather the counters that explain where the frame went and why a timer
 * row may be empty, in one place so the JSON keys stay stable.
 * Inputs: the app page.
 * Outputs: an object merged into the bench row (calls/triangles, CPU sea/ocean ms,
 * slow frames, post-boot program census, forb state, upload cost, timer status,
 * sea-pass draw flags).
 * Invariants: reads only documented `__STRAND.info()` fields; unknown fields become
 * null rather than throwing, so an older build still produces a row.
 * How to change safely: add a key here and keep the name stable - bench/HISTORY.md
 * and the local driver read these names. */
export function sampleTelemetry(page) {
  return page.evaluate(`(() => {
    const i = window.__STRAND.info();
    return {
      calls: i.calls,
      triangles: i.triangles,
      oceanMs: i.ocean.ms,
      seaMs: i.seaMesh.updateMs,
      gridTris: i.seaMesh.gridTris,
      depthBakes: i.seaMesh.depthBakes,
      // The >slowMs frames with their per-system split, when the run carries
      // ?prof=1 (frameProfile.ts). Empty otherwise.
      slowFrames: i.slowFrames,
      // Programs compiled after the boot preload; the flight gate is 0.
      programsAfterBoot: i.programsAfterBoot ?? null,
      programsAfterBootKeys: i.programsAfterBootKeys ?? [],
      // The forb field state (cells/plants/visible).
      forb: i.forb ?? null,
      // The tile-upload path: worst single-frame GL upload cost since load.
      uploadMsMax: i.uploadMsMax ?? null,
      // The JS-side program census (?prof=1): the boot snapshot, post-prewarm
      // misses with their cacheKey diff vs boot, released boot programs and
      // re-links (linkCensus.ts).
      linkCensus: i.linkCensus ?? null,
      // off (no ?bench=1), unsupported (no timer extension: every gpuMs row is empty
      // for a reason that is NOT "the frame got cheaper") or ok
      gpuTimer: i.gpuTimer,
      gpuTimerLost: i.gpuTimerLost,
      gpuTimerOutstanding: i.gpuTimerOutstanding,
      seaInRange: i.seaMesh.seaInRange,
      refractionDrawn: i.seaMesh.refractionDrawn,
      reflectionDrawn: i.seaMesh.reflectionDrawn
    };
  })()`);
}
