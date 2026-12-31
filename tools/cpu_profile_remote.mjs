/* cpu_profile_remote.mjs — local side of the 3060 CPU profile.
 * Purpose: ship the build and bench/remote/cpu_profile.mjs, run it on the real
 * GPU so the CPU cost of a frame is measured under the same conditions as the
 * bench, pull the full profile back to bench/cpu/<date>_<task>.json, and print
 * the top functions by self time plus their callers.
 * Inputs: `--task`, `--seconds`, `--gpu`, `--quality`, `--seed`, `--intervalUs`,
 * `--noBuild`.
 * Outputs: the remote's human tables on stdout, and the profile JSON locally.
 * Invariants: one Chrome on the remote at a time; only our named script is ever
 * killed (never another user's Chrome); an ssh failure exits 2 with no retry.
 * How to change safely: transport lives in tools/lib/remote.mjs; this file keeps
 * the flight/report reading, whose shape comes from bench/remote/cpu_profile.mjs. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, ROOT } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const TASK = flag(argv, '--task', 'cpu1');
const SECONDS = flag(argv, '--seconds', '20');
const QUALITY = flag(argv, '--quality', 'high');
const SEED = flag(argv, '--seed', '7');
const EXTRA = flag(argv, '--extra', '');
const GPU = flag(argv, '--gpu', 'webgl');
const INTERVAL = flag(argv, '--intervalUs', '200');

const remote = createRemote({ timeout: 360000, label: 'profile' });
remote.build(argv.includes('--noBuild'));

let stdout;
try {
  remote.ensureDirs(['dist']);
  remote.shipDist();
  remote.shipFiles('cpu_profile.mjs');
  stdout = remote.runScript(
    'cpu_profile.mjs',
    `--seconds ${SECONDS} --quality ${QUALITY} --seed ${SEED}` + (EXTRA ? ` --extra '${EXTRA}'` : '') +
      ` --gpu ${GPU} --intervalUs ${INTERVAL} --out cpu_profile.json`,
    { maxBuffer: 64 * 1024 * 1024 }
  );
  const date = new Date().toISOString().slice(0, 10);
  const local = `bench/cpu/${date}_${TASK}.json`;
  fs.mkdirSync(path.join(ROOT, 'bench', 'cpu'), { recursive: true });
  remote.pull('cpu_profile.json', local);
  const full = JSON.parse(fs.readFileSync(path.join(ROOT, local), 'utf8'));
  const s = full.summary;
  console.log(`\nflight: fps ${s.flight.fps} p50 ${s.flight.p50} p95 ${s.flight.p95} p99 ${s.flight.p99}`);
  console.log(`frames ${s.frames.n}  calls ${s.frames.callsMed}  tris ${s.frames.trisMed}  ` +
    `cpuFrameMs ${s.frames.cpuFrameMsMed} (render ${s.frames.cpuRenderMsMed})`);
  console.log('\nMAIN top self time:');
  for (const r of s.mainTop) console.log(`  ${String(r.ms).padStart(7)} ms  ${String(r.pct).padStart(5)}%  ${r.fn}`);
  for (const w of s.workersTop) {
    console.log(`\nworker ${w.url}:`);
    for (const r of w.top) console.log(`  ${String(r.ms).padStart(7)} ms  ${String(r.pct).padStart(5)}%  ${r.fn}`);
  }
  console.log('\nworst frames (cpuFrameMs):', s.frames.worst.map((f) => f.cpuFrameMs).join(' '));
  console.log('full profile:', local);

  /* Caller attribution: for the top main-thread self-time functions, which parents
   * put them on CPU. A high leaf time can be the profiler's own info() hook, which
   * is only visible through its caller. */
  const prof = full.mainProfile;
  if (prof) {
    const byId = new Map(prof.nodes.map((n) => [n.id, n]));
    const parent = new Map();
    for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
    const label = (id) => {
      const cf = byId.get(id)?.callFrame;
      return cf ? `${cf.functionName || '(anon)'}:${cf.lineNumber}` : '?';
    };
    const targets = new Set(s.mainTop.slice(0, 8).map((r) => r.fn));
    const callers = new Map();
    prof.samples.forEach((id, i) => {
      const cf = byId.get(id)?.callFrame;
      if (!cf) return;
      const key = `${cf.functionName || '(anon)'} @ ${cf.url.split('/').pop() || '?'}:${cf.lineNumber}`;
      if (!targets.has(key)) return;
      const dt = Math.max(0, prof.timeDeltas[i] ?? 0);
      const p = parent.get(id);
      const pk = `${key} <- ${p === undefined ? '(root)' : label(p)}`;
      callers.set(pk, (callers.get(pk) ?? 0) + dt);
    });
    console.log('\nMAIN callers of the top functions (ms):');
    [...callers.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18)
      .forEach(([k, v]) => console.log(`  ${String((v / 1000).toFixed(0)).padStart(6)} ms  ${k}`));
  }
} catch (e) {
  remote.killScript('cpu_profile.mjs');
  remote.offline(e, stdout ? [stdout.slice(0, 2000)] : []);
}
remote.killScript('cpu_profile.mjs');
