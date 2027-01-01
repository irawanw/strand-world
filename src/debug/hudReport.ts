/* hudReport.ts - the two strings the perf HUD shows from one Fields sample
 * (see hudSampler.ts for the data, hud.ts for who prints them).
 * Purpose: `reportLine` is the clipboard/console line - the openable URL first,
 * then the perf fields; `reportText` is the always-visible on-screen line.
 * Invariants: the URL is absolute on purpose (the report travels to a
 * different machine) and uses THIS document's origin+pathname - the app lives
 * under a path (/play/), so a hardcoded site root lands the user on the
 * landing page instead of the build they are looking at. The cam field order
 * is parseCam's order: x,z,y,yaw,pitch,tHours.
 * Every other query parameter of the page (real, rk, crouch, quality, dbg...) is
 * carried over verbatim, or the copied URL opens a different scene than the one
 * the user was looking at (11-10: `?real=1` was dropped).
 * How to change safely: keep both strings fed from the SAME sample (hud.ts),
 * or what the user copies stops being what they saw. */
import { pageSearch } from '../core/pageSearch';
import type { Config } from '../core/config';
import type { Fields } from './hudSampler';

/** The one-line report: URL first (openable), then the perf fields. */
export function reportLine(f: Fields, config: Config): string {
  return (
    `${location.origin}${location.pathname}?debug=1&seed=${config.seed}${keptParams(pageSearch())}` +
    `&cam=${f.x.toFixed(1)},${f.z.toFixed(1)},${f.y.toFixed(1)},` +
    `${f.yaw.toFixed(4)},${f.pitch.toFixed(4)},${f.tHours.toFixed(2)}` +
    ` fps=${f.fps.toFixed(1)} worst=${f.worstMs.toFixed(1)}ms cpu=${f.cpuMs.toFixed(1)}ms` +
    ` gpu=${f.gpuTimer === 'ok' ? `${f.gpuMain.toFixed(1)}ms+sea${f.gpuSea.toFixed(1)}ms` : f.gpuTimer}` +
    ` canvas=${f.canvasW}x${f.canvasH}@${f.dpr.toFixed(2)}` +
    ` renderer=${f.renderer} quality=${config.quality}`
  );
}

/** The page's own query minus the three keys reportLine writes itself, as `&k=v...`.
 * Commas stay literal so `rk=SHADOW,POST` reads the same as the user typed it. */
export function keptParams(search: string): string {
  const own = new Set(['debug', 'seed', 'cam']);
  let out = '';
  for (const [k, v] of new URLSearchParams(search)) {
    if (own.has(k)) continue;
    const enc = (x: string) => encodeURIComponent(x).replace(/%2C/gi, ',');
    out += v === '' ? `&${enc(k)}` : `&${enc(k)}=${enc(v)}`;
  }
  return out;
}

/** The on-screen line: cam, fps/worst, cpu, gpu, canvas, quality, renderer. */
export function reportText(f: Fields, config: Config): string {
  const gpu =
    f.gpuTimer === 'ok'
      ? `gpu ${f.gpuMain.toFixed(1)}+sea${f.gpuSea.toFixed(1)}ms`
      : `gpu ${f.gpuTimer}`;
  const r = f.renderer.length > 56 ? `${f.renderer.slice(0, 53)}...` : f.renderer;
  return (
    `cam ${f.x.toFixed(1)},${f.z.toFixed(1)},${f.y.toFixed(1)} ` +
    `yaw ${f.yaw.toFixed(3)} pitch ${f.pitch.toFixed(3)} t ${f.tHours.toFixed(2)}h | ` +
    `${f.fps.toFixed(1)} fps worst ${f.worstMs.toFixed(1)}ms | ` +
    `cpu ${f.cpuMs.toFixed(1)}ms | ${gpu} | ` +
    `${f.canvasW}x${f.canvasH} dpr ${f.dpr.toFixed(2)} | ${config.quality} | ${r}`
  );
}
