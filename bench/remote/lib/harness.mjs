/* harness.mjs — public entry point for the 3060-side harness.
 * Purpose: the probes import one module (`./lib/harness.mjs`) and get argv,
 * static serving, Chrome launch and page readiness, without caring which small
 * file implements each concept.
 * Inputs/outputs: re-exports only; see args.mjs, staticServer.mjs, chrome.mjs
 * and page.mjs for the contracts.
 * Invariants: `bench/remote/lib/` is shipped as a unit by tools/lib/remote.mjs;
 * `../chrome-flags.mjs` stays at the deploy root, so a harness script runs from
 * `~/strand-bench/<script>.mjs` exactly as before.
 * How to change safely: add an export here only when it is genuinely shared;
 * a one-script helper stays in that script. */
export { flag } from './args.mjs';
export { startStaticServer, startHtmlServer } from './staticServer.mjs';
export { CHROME, launchChrome, closeChrome } from './chrome.mjs';
export {
  CONVERGED,
  GPU_REPORT_POLL,
  SETTLE,
  SETTLE_STREAMS,
  settle,
  openStrandPage,
  navigateStrandPage,
  openAppPage,
  gotoApp,
  waitForStrand,
  waitForReady,
  waitForConverged,
  churnQuietExpr,
  waitForChurnQuiet,
  waitForFrameAbove,
  waitForAppFrames,
  warmSettleQuiet,
  runBenchProbe,
  runStrandProbe
} from './page.mjs';
