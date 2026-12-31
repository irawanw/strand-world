/* cpu1_report.mjs — throwaway analysis for the CPU1 flight proof.
 * Reads bench/<date>_<task>.json files produced by tools/bench_remote.mjs with the
 * flight trace and prints, per run: flight percentiles, travelled distance, and the
 * per-second table (cam, dist, tris, calls, per-kind instances, pending/outstanding).
 * Usage: node tools/cpu1_report.mjs <task> [<task> ...] */
import fs from 'node:fs';

const date = new Date().toISOString().slice(0, 10);
for (const task of process.argv.slice(2)) {
  const p = `bench/${date}_${task}.json`;
  if (!fs.existsSync(p)) {
    console.log('MISSING', p);
    continue;
  }
  const j = JSON.parse(fs.readFileSync(p, 'utf8'));
  const tr = j.flightTrace ?? [];
  console.log(
    `== ${task}: fps ${j.fps} p50 ${j.p50} p95 ${j.p95} p99 ${j.p99} | travelled ${j.flightDistM} m | samples ${tr.length}`
  );
  if (tr.length === 0) continue;
  const kind = (s, k) => {
    const v = s[k];
    if (!v) return '-';
    const pend = v.pend ?? '-';
    const out = v.out ?? '-';
    const hole = v.holeM === undefined ? '-' : v.holeM < 0 ? 'inf' : Math.round(v.holeM);
    return `${v.inst ?? '?'}i p${pend} o${out} h${hole}`;
  };
  console.log('t   camX   camZ   dist  tris    calls  rock              bush              tree              palm              grass');
  for (const s of tr) {
    console.log(
      [
        s.t.toFixed(1).padStart(4),
        s.cam[0].toFixed(0).padStart(6),
        s.cam[2].toFixed(0).padStart(6),
        String(s.distM).padStart(6),
        String(s.tris).padStart(7),
        String(s.calls).padStart(5),
        kind(s, 'rock').padEnd(17),
        kind(s, 'bush').padEnd(17),
        kind(s, 'tree').padEnd(17),
        kind(s, 'palm').padEnd(17),
        `${s.grass?.inst ?? '?'}i nd${s.grass?.near ? 1 : 0} b${Math.round(s.grass?.builds ?? 0)}`
      ].join(' ')
    );
  }
  const sums = {};
  for (const k of ['rock', 'bush', 'tree', 'palm']) {
    sums[k] = tr.reduce((a, s) => a + (s[k]?.pend ?? 0), 0);
  }
  const life = tr.at(-1);
  console.log(
    'lifetime pending-sum', JSON.stringify(sums),
    'requeued', JSON.stringify(Object.fromEntries(['rock', 'bush', 'tree', 'palm'].map((k) => [k, life[k]?.rq ?? '-']))),
    'dropped', JSON.stringify(Object.fromEntries(['rock', 'bush', 'tree', 'palm'].map((k) => [k, life[k]?.drop ?? '-'])))
  );
}
