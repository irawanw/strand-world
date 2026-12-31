/* hud.ts - the perf HUD (`?debug=1`): one always-visible line the USER can
 * read and copy, because a desktop-only slowdown does NOT reproduce in the
 * headless bench - the numbers have to come out of the user's own browser.
 * Shows: camera x,y,z + yaw,pitch (rad) + time of day (h), live fps (1 s mean
 * and the worst frame inside it), CPU frame ms, GPU ms when the timer query
 * exists (`main` plus the summed `sea.*` segments), canvas drawing-buffer
 * pixels x devicePixelRatio, UNMASKED_RENDERER, and the quality preset.
 * Key Z or C (or the [copy] button) puts ONE line on the clipboard AND the console:
 * the openable URL `?debug=1&seed=..&cam=x,z,y,yaw,pitch,tHours` followed by
 * the perf fields - directly openable elsewhere and shootable with `--cam`.
 * Layout: this file is the wiring (DOM, button, key, 1 Hz tick); the data
 * sampler is hudSampler.ts, the two strings hudReport.ts, the clipboard
 * hudClipboard.ts.
 * Contract: no scene/state mutation. One `sample()` per second feeds BOTH the
 * line and the clipboard, so what the user copies is what they saw. info()
 * walks the scene for the tri census, hence 1 Hz (it is also why the fps line
 * is a mean, not a jitter meter). Timing comes from the bus 'frame' event
 * (dev.ts rule: never its own rAF).
 * How to change safely: the cam field order is the Pose order is parseCam's
 * order - x,z,y,yaw,pitch,tHours. Keep them equal or a copied URL lands the
 * wrong camera. */
import type { App } from '../app/App';
import type { Config } from '../core/config';
import { createHudSampler } from './hudSampler';
import { reportLine, reportText } from './hudReport';
import { writeClipboard } from './hudClipboard';

export function installHud(app: App, config: Config): void {
  if (!config.debug) return;

  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;left:8px;top:8px;z-index:9999;padding:4px 8px;border-radius:4px;' +
    'font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#eaeaea;' +
    'background:rgba(0,0,0,0.55);max-width:94vw;white-space:pre-wrap;user-select:text';
  const copyBtn = document.createElement('button');
  copyBtn.textContent = 'copy (Z)';
  copyBtn.style.cssText =
    'font:inherit;color:#8fd;background:transparent;border:1px solid #555;' +
    'border-radius:3px;margin-right:8px;cursor:pointer';
  el.appendChild(copyBtn);
  const text = document.createElement('span');
  el.appendChild(text);
  document.body.appendChild(el);

  const sample = createHudSampler(app);
  let last = sample();

  const copyReport = async (): Promise<void> => {
    const line = reportLine(last, config);
    // The console copy is not a fallback, it is a SECOND delivery: the shot/bench
    // harnesses read console output, and a headless run has no clipboard.
    console.log(`[hud] ${line}`);
    const ok = await writeClipboard(line);
    copyBtn.textContent = ok ? 'copied' : 'FAILED - see console';
    window.setTimeout(() => (copyBtn.textContent = 'copy (Z)'), 1200);
  };

  copyBtn.addEventListener('click', () => void copyReport());
  // Capture phase: with ?debug=1 the copy key Z wins over the player's Z (creep), which
  // listens in the bubble phase on window; without ?debug=1 Z is creep as before.
  window.addEventListener(
    'keydown',
    (e) => {
      // Plain C or Z only: Ctrl/Meta+C must stay the browser's own copy, and typing in a
      // lil-gui number field must not fire the report.
      if ((e.code !== 'KeyC' && e.code !== 'KeyZ') || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))
        return;
      if (e.code === 'KeyZ') e.stopImmediatePropagation();
      if (!e.repeat) void copyReport();
    },
    { capture: true },
  );

  window.setInterval(() => {
    last = sample();
    text.textContent = reportText(last, config);
  }, 1000);
}
