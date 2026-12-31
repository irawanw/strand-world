/* cloudWait.mjs - shared helpers for the screen-cloud probes on the 3060.
 * Purpose: one argv flag reader and one stream-convergence wait used by
 * cloud_cams.mjs and cloud_motion.mjs, so the probes do not copy the helper.
 * Inputs: argv (process.argv.slice(2)) for cloudFlag; a Puppeteer page that has
 * already passed the loader-gone check for waitCloudReady.
 * Outputs: cloudFlag(argv, name, fallback) -> string; waitCloudReady(page) ->
 * Promise<boolean>: true when pending and inFlight stay 0 for 20 consecutive
 * frames (30 s cap, same convergence rule as fastshot.mjs).
 * Invariants: never throws on timeout (returns false); runs under the GPU lock.
 * How to change safely: keep the 20-frame stability rule in lockstep with
 * fastshot.mjs waitReady. */
export function cloudFlag(argv, n, d) {
  const a = argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
}

export async function waitCloudReady(page) {
  return page.evaluate(async () => {
    const t0 = performance.now();
    let ok = 0;
    const raf = () => new Promise((r) => globalThis.requestAnimationFrame(r));
    while (performance.now() - t0 < 30000) {
      await raf();
      const i = globalThis.window.__STRAND.info();
      ok = (i.pending ?? 0) === 0 && (i.inFlight ?? 0) === 0 ? ok + 1 : 0;
      if (ok >= 20) return true;
    }
    return false;
  });
}
