/* chrome.mjs — the one Chrome launch wrapper for the 3060-side harnesses.
 * Purpose: every remote script opened Chrome with its own copy of the same
 * `puppeteer.launch({ executablePath, headless, args: chromeArgs(...) })` block.
 * This module owns that block, and delegates flag selection to
 * `../chrome-flags.mjs` (the single source of GPU flags).
 * Inputs: `{ gpu, angle, uncapped, extra, protocolTimeout, headless }`.
 * Outputs: a connected Browser; `closeChrome()` swallows close errors so a
 * failed run still exits through the caller's `finally`.
 * Invariants: ONLY this file hard-codes the Chrome binary; the GPU flag sets are
 * never re-implemented here.
 * How to change safely: a new flag belongs in chrome-flags.mjs next to its
 * justification; this wrapper only forwards it. */
import puppeteer from 'puppeteer-core';
import { chromeArgs } from '../chrome-flags.mjs';

export const CHROME = '/usr/bin/google-chrome';

/**
 * Launch headless Chrome for one harness run.
 * `gpu` is the backend name the app is asked to boot ('webgl' or 'webgpu'); the
 * remaining options forward to `chromeArgs()`.
 */
export async function launchChrome({
  gpu = 'webgl',
  angle,
  uncapped = false,
  extra = [],
  protocolTimeout,
  headless = true
} = {}) {
  const opts = { executablePath: CHROME, headless, args: chromeArgs(gpu, { uncapped, angle, extra }) };
  if (protocolTimeout !== undefined) opts.protocolTimeout = protocolTimeout;
  return puppeteer.launch(opts);
}

/** Close a browser without letting a close failure mask the real error. */
export async function closeChrome(browser) {
  if (browser) await browser.close().catch(() => {});
}
