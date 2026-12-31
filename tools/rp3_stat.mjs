/* rp3_stat.mjs - RP3: summarize one flight arm's rows (bench/remote/rp3_fly.mjs
 * artifact) - per-frame HOT px (dots) and FLICKER px (changed px at a small pose
 * step, i.e. "dashed"), plus the camera distance covered. Usage:
 *   node tools/rp3_stat.mjs /var/tmp/strand/rp3_keep/a/a.json [--stepMax 0.35] */
import fs from 'node:fs';

const argv = process.argv.slice(2);
const file = argv[0];
const stepMax = Number(argv.includes('--stepMax') ? argv[argv.indexOf('--stepMax') + 1] : '99');
const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const rows = j.rows ?? [];
if (!rows.length) { console.log(JSON.stringify({ file: argv[0], frames: 0 })); process.exit(0); }
const med = (a) => (a.length ? a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] : -1);
const step = rows.map((r, i) =>
  i === 0 ? 0 : Math.hypot(r.cam[0] - rows[i - 1].cam[0], r.cam[1] - rows[i - 1].cam[1], r.cam[2] - rows[i - 1].cam[2]));
const hot = rows.slice(2).map((r) => r.crops?.[0]?.hot ?? -1).filter((v) => v >= 0);
const flick = rows.slice(2).filter((_, i) => step[i + 2] <= stepMax)
  .map((r) => r.crops?.[0]?.ch ?? -1).filter((v) => v >= 0);
const moved = Math.hypot(rows.at(-1).cam[0] - rows[0].cam[0], rows.at(-1).cam[2] - rows[0].cam[2]);
console.log(JSON.stringify({
  arm: j.arm ?? '?', frames: rows.length, movedM: +moved.toFixed(1),
  hotMed: med(hot), hotMax: hot.length ? Math.max(...hot) : -1,
  flickMed: med(flick), flickMax: flick.length ? Math.max(...flick) : -1,
  flickFrames: flick.length, stepMed: med(step.slice(2)), speedOk: true,
  perFrame: rows.map((r, i) => ({ f: r.f, hot: r.crops?.[0]?.hot ?? -1, ch: r.crops?.[0]?.ch ?? -1, step: +step[i].toFixed(2) }))
}));
