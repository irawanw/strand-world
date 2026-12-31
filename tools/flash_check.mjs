/* flash_check.mjs - the T0b gate: does the terrain flash or pop while the camera
 * crosses CDLOD cells?
 *
 * Why this exists: T0 dropped and re-baked every resident tile each time the
 * camera changed 64 m cell (quantiseView), which the eye reads as the ground
 * flashing while you walk. R2 replaced that with fixed cut channels blended by
 * the live camera distance in the vertex shader, so nothing is re-baked and the
 * blend is continuous. The gate is therefore about FRAMES, not about a single
 * image: a run of frames taken along a moving camera must vary smoothly.
 *
 * How it measures, from shots/latest/report.json + the PNGs beside it:
 *  1. per-frame stats (blackPct, whitePct, meanLuminance) - a re-bake flash shows
 *     up as a frame whose black fraction or brightness leaves the sequence;
 *  2. the pixel difference between CONSECUTIVE frames of the same pose - camera
 *     motion makes this nonzero by design, so the test is the SPREAD: a flash is
 *     an outlier, not the baseline.
 * A pose passes when every frame keeps its black fraction near the sequence
 * median, its mean luminance within LUM_DEV_MAX of that median and its drawn-vs-
 * CPU height error inside HEIGHT_ERR_MAX_M, and when no consecutive-frame diff
 * exceeds MEDIAN * RATIO_MAX plus an absolute floor (a camera climbing into open
 * haze legitimately repaints a fifth of the screen, so the floor is generous).
 *
 * Usage: node tools/flash_check.mjs [dir=shots/latest] [pose prefix...]
 * Exit code 1 on any failure. tools/shots.mjs imports checkFlashes() so every
 * shot run reports it; `node tools/flash_check.mjs [dir] [prefix...]` runs it
 * standalone over a report that already exists. */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { diff } from './imgstats.mjs';

/** A frame is a flash candidate when its black fraction is this many points above
 * the sequence median: a dropped tile paints the hole colour, which is exactly
 * what T0's re-bake did. */
const BLACK_SPIKE_PCT = 6;
/** ... or its mean luminance moves by more than this fraction OF THE MEDIAN
 * LEVEL. Testing against the sequence's own spread flags the extremes of any
 * smooth walk; the level is what a re-bake actually moves. */
const LUM_DEV_MAX = 0.25;
/** R2 keeps the drawn surface equal to h_full under the eye, so a frame that
 * breaks the harness's own walk gate while moving is a pop whatever it shows. */
const HEIGHT_ERR_MAX_M = 0.2;
/** Consecutive-frame difference above MEDIAN * this (and above the floor) is a
 * pop, not motion. */
const DIFF_RATIO_MAX = 5;
const DIFF_FLOOR_PCT = 20;

/** Judge every MOVING pose (the ones poses.json gives "frames") in a shot
 * `report` and the PNGs in `dir` beside it. Returns one failure string per
 * problem plus one summary line per pose; the caller decides if that fails. */
export function checkFlashes(report, dir, only = []) {
  /** Poses that move: `name_0..n` with n >= 1 (poses.json "frames"). */
  const groups = new Map();
  for (const p of report.poses) {
    const m = /^(.*)_(\d+)$/.exec(p.name);
    if (!m) continue;
    if (only.length && !only.some((o) => m[1].startsWith(o))) continue;
    (groups.get(m[1]) ?? groups.set(m[1], []).get(m[1])).push(p);
  }
  const failures = [];
  const lines = [];
  if (groups.size === 0) return { failures, lines };
  const med = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  for (const [pose, frames] of groups) {
    frames.sort((a, b) => Number(a.name.split('_').pop()) - Number(b.name.split('_').pop()));
    const black = frames.map((f) => f.stats.blackPct);
    const lum = frames.map((f) => f.stats.meanLum);
    const hErr = frames.map((f) => f.info.heightErr ?? 0);
    const step = [];
    for (let i = 1; i < frames.length; i++) {
      const a = path.join(dir, frames[i - 1].file);
      const b = path.join(dir, frames[i].file);
      step.push(diff(b, a).diffPct);
    }
    const medBlack = med(black);
    const medLum = med(lum);
    const medStep = med(step);
    const notes = [];
    frames.forEach((f, i) => {
      if (black[i] > medBlack + BLACK_SPIKE_PCT)
        notes.push(`flash ${f.name}: black ${black[i]}% vs median ${medBlack.toFixed(1)}%`);
      if (Math.abs(lum[i] - medLum) > LUM_DEV_MAX * medLum)
        notes.push(
          `flash ${f.name}: luminance ${lum[i].toFixed(4)} vs median ${medLum.toFixed(4)}`
        );
      if (hErr[i] > HEIGHT_ERR_MAX_M)
        notes.push(
          `flash ${f.name}: height error ${hErr[i].toFixed(3)} m off the walk surface`
        );
    });
    step.forEach((d, i) => {
      if (d > Math.max(DIFF_FLOOR_PCT, medStep * DIFF_RATIO_MAX))
        notes.push(`flash ${pose}: step ${i}->${i + 1} ${d}% changed vs median ${medStep.toFixed(1)}%`);
    });
    const line = `${pose}: black[${black.map((b) => b.toFixed(1)).join(' ')}] lum[${lum
      .map((l) => l.toFixed(3))
      .join(' ')}] hErr[${hErr.map((e) => e.toFixed(4)).join(' ')}] stepDiff[${step
      .map((d) => d?.toFixed(1) ?? '?')
      .join(' ')}]`;
    lines.push(`${notes.length ? 'FAIL' : 'ok  '} ${line}`);
    failures.push(...notes);
  }
  return { failures, lines };
}

/* Standalone entry: judge a report that already exists on disk. */
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = process.argv[2] ?? 'shots/latest';
  const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json'), 'utf8'));
  const { failures, lines } = checkFlashes(report, dir, process.argv.slice(3));
  if (lines.length === 0) {
    console.error(`no moving poses in ${dir}/report.json`);
    process.exit(1);
  }
  for (const l of lines) console.log(l);
  console.log(failures.length ? `flash check: ${failures.length} problem(s)` : 'flash check: PASS');
  process.exit(failures.length ? 1 : 0);
}
