/* pl_gpu_segments.mjs — local side of the GPU-segment table.
 * Purpose: answer "where are the frame's GPU milliseconds" on the real RTX 3060:
 * one row per drawing system inside the single main scene draw (measured by
 * hiding it for a window of frames), plus the sea's own offscreen passes, per
 * pose. This is the input to the next optimisation decision.
 * Inputs: `--poses`, `--res`, `--quality`, `--seed`, `--frames`, `--passFrames`,
 * `--vsync`, `--query`, `--tag`, `--no-build`.
 * Outputs: the table on stdout and bench/<date>_<tag>.json.
 * Invariants: ONE run per invocation (the box is shared); an ssh failure exits 2
 * with no retry. Unlike the numeric bench, this does not append a HISTORY row:
 * the frame total is measured there; this tool only splits it.
 * How to change safely: transport lives in tools/lib/remote.mjs. The table's
 * "calls -N" column is the proof a hide state really removed draws — do not
 * drop it, a large ms delta with 0 calls is noise. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, ROOT } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const POSES = flag(argv, '--poses', 'veg_walk,veg_grove,sea_shore,vista');
const RES = flag(argv, '--res', '1920x1080');
const QUALITY = flag(argv, '--quality', 'high');
const SEED = flag(argv, '--seed', '7');
const FRAMES = flag(argv, '--frames', '20');
const QUERY = flag(argv, '--query', '');
const TAG = flag(argv, '--tag', 'g0');
const PASSFRAMES = flag(argv, '--passFrames', '30');
const VSYNC = flag(argv, '--vsync', 'off');

const remote = createRemote({ timeout: 600000, label: 'sweep' });
remote.build(argv.includes('--no-build'));

let json;
try {
  remote.ensureDirs(['dist']);
  remote.shipDist();
  remote.shipFiles('gpu_segments.mjs');
  const out = remote.runScript(
    'gpu_segments.mjs',
    // Quote --poses so the whole list is one ssh arg. gpu_segments.mjs splits
    // it on `,` OR `;` (each spec `name@x:z:y:yaw:pitch:t`), so either works.
    `--res ${RES} --quality ${QUALITY} --seed ${SEED} --poses '${POSES}'` +
      ` --frames ${FRAMES} --passFrames ${PASSFRAMES} --vsync ${VSYNC}` +
      (QUERY ? ` --query '${QUERY}'` : '')
  );
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.killScript('gpu_segments.mjs');
  remote.offline(e);
}
remote.killScript('gpu_segments.mjs');

/** One pose's table: the main draw's cost per hidden system (baseline minus the
 * state's main time), then the sea's segments, which are absolute. */
function table(pose, r) {
  const seg = r.segments ?? {};
  const cps = r.callsPerState ?? {};
  const base = seg.main ?? Number.NaN;
  const baseCalls = cps.none;
  const rows = [];
  for (const state of r.states ?? []) {
    if (state === 'none') continue;
    const hidden = seg[`main:${state}`];
    if (hidden === undefined) continue;
    rows.push([state, +(base - hidden).toFixed(2), cps[state]]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  const notes = [];
  if (r.lost) notes.push(`${r.lost} queries lost`);
  if (r.outstanding) notes.push(`${r.outstanding} still landing`);
  const lines = [
    `${pose}  ${r.res ?? ''} fps ${r.fps} calls ${baseCalls ?? r.calls}  ` +
      `(main ${base} ms GPU span, cpu ${r.cpuMs?.frame ?? '?'} ms/frame, ` +
      `${r.cpuMs?.render ?? '?'} ms in render, ${r.framesPerState ?? FRAMES} frames/state` +
      (notes.length ? `, ${notes.join(', ')}` : '') +
      ')'
  ];
  // `calls -N` is the proof the state really removed draws; a row with -0 and a big
  // ms delta is noise or a shared cost, not that system.
  for (const [name, ms, calls] of rows) {
    const pct = base > 0 ? Math.round((100 * ms) / base) : 0;
    const drop = calls === undefined || baseCalls === undefined ? '?' : baseCalls - calls;
    lines.push(
      `  ${name.padEnd(12)} ${String(ms).padStart(6)} ms  ${String(pct).padStart(2)}%  ` +
        `calls ${String(calls ?? '?').padStart(4)} (-${drop})  frame left ${seg[`main:${name}`]} ms`
    );
  }
  // The pass window (`--passFrames`, nothing hidden): the sea's offscreen passes and the
  // systems' own render() calls, each with its own query. These numbers OVER-READ the
  // frame (a query pair costs a barrier of its own), so they rank the passes; only the
  // hide-sweep rows above are differences of one single-query span and can be summed.
  const pass = r.passSegments ?? {};
  const named = Object.entries(pass)
    .filter(([n]) => n !== 'main' && !n.startsWith('main:'))
    .sort((a, b) => b[1] - a[1]);
  if (named.length) {
    lines.push(`  pass window ${r.passFps} fps, ${named.length} named segments (rank only):`);
    for (const [name, ms] of named) {
      lines.push(`  ${name.padEnd(12)} ${String(ms).padStart(6)} ms`);
    }
  }
  return lines.join('\n');
}

const date = new Date().toISOString().slice(0, 10);
fs.mkdirSync(path.join(ROOT, 'bench'), { recursive: true });
const jsonPath = path.join(ROOT, 'bench', `${date}_${TAG}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2));
console.log('gpu:', json.gpu, '|', json.res, json.quality, 'seed', json.seed, 'vsync', json.vsync);
for (const [pose, r] of Object.entries(json.poses ?? {})) console.log(table(pose, r));
console.log('wrote', jsonPath);
