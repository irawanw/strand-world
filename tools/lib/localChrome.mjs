/* localChrome.mjs — Chrome bootstrap for the analysis probes, with a hard
 * host guard.
 * Purpose: `probe_boot`, `probe_pose`, `probe_scene`, `probe_sea_info`,
 * `probe_gpu_sweep` and `pl_profile_remote` all serve `dist/` and launch headless
 * Chrome. This names the launch once and refuses it on the machine that must never
 * run it.
 * Inputs: optional `{ gpu, uncapped, extra, protocolTimeout }`; `CHROME` overrides
 * the browser path. `STRAND_PROBE_GPU=1` selects the real-GPU flag set, otherwise
 * SwiftShader is used.
 * Outputs: `{ server, browser }` from `startLocalProbe()`, or a Browser from
 * `launchLocalChrome()`; the caller owns cleanup.
 * Invariants: NO Chrome on dev-box, in any mode. Local Chrome/SwiftShader runs
 * have frozen that box, so `assertChromeAllowed()` throws there and every Chrome
 * run goes to the 3060 instead. SwiftShader is only the fallback for a non-dev-box
 * host that has no usable GPU; it is not a licence to launch locally.
 * How to change safely: a new probe flag goes here only if several probes want it;
 * a probe-specific flag stays at that call site. The remote harness lives in
 * bench/remote/lib/ and never uses this file.
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { startServer } from '../serve.mjs';
import { chromeArgs } from '../../bench/remote/chrome-flags.mjs';

export * from '../../bench/remote/lib/page.mjs';

/** Repository root (the parent of tools/). */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The bundled Chrome, unless CHROME points at another install. */
export const CHROME =
  process.env.CHROME ??
  path.join(
    process.env.HOME ?? '',
    '.cache/puppeteer/chrome/linux-156.0.8078.47/chrome-linux64/chrome'
  );

/** The machine that must never launch a browser. */
const FORBIDDEN_HOST = 'dev-box';

/** Throw on dev-box; callers on the 3060 (or another host) continue. */
export function assertChromeAllowed() {
  if (os.hostname() === FORBIDDEN_HOST) {
    throw new Error(
      `Chrome is forbidden on ${FORBIDDEN_HOST}: local Chrome/SwiftShader runs have frozen ` +
        'this box. Run this probe on the 3060 (gpu-box.local) instead, or use the remote ' +
        'harness in bench/remote/.'
    );
  }
}

/** Launch headless Chrome after the host guard. `STRAND_PROBE_GPU=1` uses the
 * real-GPU flag set; otherwise SwiftShader. */
export async function launchLocalChrome({
  gpu = 'webgl',
  uncapped = false,
  extra = [],
  protocolTimeout
} = {}) {
  assertChromeAllowed();
  const args = process.env.STRAND_PROBE_GPU
    ? [...chromeArgs(gpu, { uncapped, extra }), '--no-sandbox', '--mute-audio']
    : ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'];
  const options = { executablePath: CHROME, headless: true, args };
  if (protocolTimeout !== undefined) options.protocolTimeout = protocolTimeout;
  return puppeteer.launch(options);
}

/** Serve dist/ on a free port and launch headless Chrome (guarded). */
export async function startLocalProbe(options = {}) {
  assertChromeAllowed();
  const server = await startServer({ root: path.join(ROOT, 'dist'), port: 0 });
  const browser = await launchLocalChrome(options);
  return { server, browser };
}
