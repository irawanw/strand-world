/* bench_remote.mjs — local side of the 3060 real-GPU bench (AGENTS.md Testing).
 * Flow: vite build -> rsync dist/ + bench/remote/bench.mjs to
 * user@gpu-box.local:~/strand-bench/ -> ssh node bench.mjs -> parse
 * stdout JSON -> bench/<date>_<task>[_<res>].json + append bench/HISTORY.md
 * row -> (--shots) rsync shots back into bench/shots/<date>_<task>/.
 * Invariants: ONE run per invocation (the box is shared; never loop it); on failure our
 * own bench process is killed - NEVER `pkill -f google-chrome`, another user's Chrome
 * runs there; ssh failure -> "3060 offline", exit 2, no retry
 * (caller logs it and continues).
 * Usage: node tools/bench_remote.mjs [--task name] [--res 1920x1080]
 *        [--quality high] [--seconds 20] [--seed 7] [--shots]
 *        [--shotPoses open_ocean,sea_level,breakers]
 *        [--gpu webgl|webgpu] [--poses walk_path,vista --poseSeconds 5]
 *        [--noBuild] [--query "&rain=0.85&pose=rain_ground"] [--wgsl]
 * --wgsl dumps every WGSL module the device compiled (bench/remote/bench.mjs writes
 * `shots/wgsl/*.wgsl`) - the only way to see what TSL actually emitted.
 * --gpu asks the app for that backend (`?gpu=webgpu`, PLAN.md "WG") and switches the
 * remote Chrome flags with it; the row records `requested` vs `actual`, so a WebGPU
 * run that silently stayed on WebGL is visible in bench/HISTORY.md.
 * --poses adds a still-camera p50/p95/p99 + GPU-ms row per pose (the baseline).
 * --shotPoses picks the poses the real GPU screenshots (default default,side,wide);
 * --shots rsyncs them back, so the visual gate runs on the 3060, not on this box.
 * --query forwards extra app URL parameters to the remote bench, so a weather
 * preset can be timed on the real GPU; it must not contain a single quote. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, ROOT, HOST, REMOTE, SSH } from './lib/remote.mjs';

const argv = process.argv.slice(2);
/** Flag lookup; accepts the dashed or bare form. */
const arg = (name, dflt) => flag(argv, name, dflt);
const SHOTS = argv.includes('--shots');
/** `--wgsl`: pull the dumped shader modules too (bench/remote/bench.mjs writes shots/wgsl). */
const WGSL = argv.includes('--wgsl');
/** `--trace`: bench/remote/bench.mjs records a Chrome trace (gpu/viz/cc +
 * devtools.timeline) and this side scps it to bench/trace/<date>_<task>.json. */
const TRACE = argv.includes('--trace');
/** `--flightShots`: route PNGs at t=5/10/15 s (bench.mjs writes them
 * to the shots dir; the pull below brings them back). */
const FLIGHT_SHOTS = argv.includes('--flightShots');
const TASK = arg('--task', 'app');
const RES = arg('--res', '1920x1080');
const QUALITY = arg('--quality', 'high');
const SECONDS = arg('--seconds', '20');
const SEED = arg('--seed', '7');
const QUERY = arg('--query', '');
/** `--cam x,z,y,yaw,pitch,tHours` boots/measures the exact camera. */
const CAM = arg('--cam', '');
const SHOT_POSES = arg('--shotPoses', '');
const GPU = arg('--gpu', 'webgl') === 'webgpu' ? 'webgpu' : 'webgl';
/** The ANGLE backend for the remote Chrome. `gl` = the user's
 * desktop configuration (ANGLE OpenGL); the default `vulkan` keeps every existing
 * row's meaning. The row's `gpu` string proves what came up. */
const ANGLE = arg('--angle', 'vulkan');
const POSES = arg('--poses', '');
const POSE_SECONDS = arg('--poseSeconds', '5');
/* These were NOT forwarded (silent default on the remote) - a run with
 * --shotStep 2400 actually froze at the default 3600. Forward them all. */
const SHOT_STEP = arg('--shotStep', '');
const TELE_AWAY = arg('--teleAway', '');
const TELE_AWAY_S = arg('--teleAwayS', '');
const TELE_BACK_S = arg('--teleBackS', '');

const remote = createRemote({ timeout: 360000, label: 'bench' });
const run = remote.run;

/* `--noBuild` skips the vite build: a caller that already built (a debug-view sweep over
 * one build) must not pay 8 s and a rebuild per run. */
remote.build(argv.includes('--noBuild'));

let json;
try {
  remote.ensureDirs(['dist', 'shots']);
  remote.shipDist();
  remote.shipFiles('bench.mjs');
  const out = remote.runScript(
    'bench.mjs',
    `--res ${RES} --quality ${QUALITY} --seconds ${SECONDS} --seed ${SEED}` +
      `${SHOTS ? ' --shots' : ''}${FLIGHT_SHOTS ? ' --flightShots' : ''}${SHOT_POSES ? ` --shotPoses ${SHOT_POSES}` : ''}${TRACE ? ' --trace' : ''}` +
      `${GPU === 'webgpu' ? ' --gpu webgpu' : ''}${ANGLE !== 'vulkan' ? ` --angle ${ANGLE}` : ''}` +
      `${POSES ? ` --poses '${POSES}' --poseSeconds ${POSE_SECONDS}` : ''}` +
      `${QUERY ? ` --query '${QUERY}'` : ''}` +
      `${CAM ? ` --cam '${CAM}'` : ''}` +
      `${SHOT_STEP ? ` --shotStep ${SHOT_STEP}` : ''}` +
      `${TELE_AWAY ? ` --teleAway ${TELE_AWAY} --teleAwayS ${TELE_AWAY_S || 20} --teleBackS ${TELE_BACK_S || 10}` : ''}` +
      `${WGSL ? ' --wgsl' : ''}` +
      `${argv.includes('--dup') ? ' --dup' : ''}`,
    // `--capped` keeps vsync ON on the remote Chrome (see bench.mjs): the p99 A/B.
    { env: `BENCH_UNCAPPED=${argv.includes('--capped') ? '0' : '1'}` }
  );
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  // Kill ONLY our bench: another user's Chrome runs on this box, so a broad
  // `pkill -f google-chrome` is forbidden. Our script closes its own browser in
  // `finally`; killing the script is what unsticks a run that hung.
  remote.killScript('bench.mjs');
  remote.offline(e);
}
remote.killScript('bench.mjs');

const date = new Date().toISOString().slice(0, 10);
const resTag = RES === '1920x1080' ? '' : `_${RES.replace('x', 'p')}`;
fs.mkdirSync(path.join(ROOT, 'bench'), { recursive: true });
const jsonPath = path.join(ROOT, 'bench', `${date}_${TASK}${resTag}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(json, null, 2));
/* HARD FAIL on a shader error: a GLSL redefinition
 * killed every blade and the round still "completed" - the shots were blank
 * and only errorText knew. A Shader Error means the frame is garbage, so this
 * must stop the tool before the HISTORY rows and the shot fetch. The json
 * written above is the diagnostic. */
const errText = Array.isArray(json.errorText)
  ? json.errorText.join('\n')
  : String(json.errorText ?? '');
if (errText.includes('Shader Error')) {
  console.error('HARD FAIL: Shader Error in console:\n' + errText.slice(0, 2000));
  console.error('diagnostic json:', jsonPath);
  process.exit(3);
}

const histPath = path.join(ROOT, 'bench', 'HISTORY.md');
if (!fs.existsSync(histPath)) {
  fs.writeFileSync(histPath, '# 3060 bench history\n| date | task | res | quality | fps | p50 | p95 | p99 | gpu frame ms | heap MB | gpu |\n|---|---|---|---|---|---|---|---|---|---|---|\n');
}
// `main` is the main scene draw's span; `scene` is the legacy alias.
const gpuScene = json.gpuMs?.main ?? json.gpuMs?.scene ?? 'n/a';
/** A markdown table cell must not hold a pipe: the WebGPU adapter line reads
 * "webgpu | nvidia | ampere", which silently split every such row into extra columns. */
const cell = (v) => String(v ?? '?').replaceAll('|', '/');
fs.appendFileSync(histPath,
  `| ${date} | ${TASK}${resTag} | ${RES} | ${QUALITY} | ${json.fps} | ${json.p50} | ${json.p95} | ${json.p99} | ${gpuScene} | ${json.heapMB} | ${cell(json.gpu)} |\n`);
/* Still-pose rows (the baseline, PLAN.md "WG"): the flight row above answers "is the
 * whole build fast"; these answer "which pose costs what GPU time", which is the number
 * each WebGPU step must beat, pose by pose. They go in their own block because the
 * columns differ ON PURPOSE: at an uncapped rAF and a still camera the loop free-runs, so
 * a wall p50 there is the JS submission cadence (1.6 ms at 4 M triangles), not the frame.
 * GPU ms is the cross-backend number: WebGL from
 * EXT_disjoint_timer_query_webgl2, WebGPU from timestamp queries, both in the same unit. */
const poses = json.poses ?? {};
if (Object.keys(poses).length > 0) {
  const be = `${json.backend?.requested ?? '?'}/${json.backend?.actual ?? '?'}`;
  fs.appendFileSync(histPath, `\n### still poses ${date} ${TASK}${resTag} (${RES} ${QUALITY}, backend ${be}, ${cell(json.gpuAdapter)})\n| pose | gpu main ms | gpu sea ms | cpu frame ms | calls | triangles |\n|---|---|---|---|---|---|\n`);
  for (const [pose, r] of Object.entries(poses)) {
    fs.appendFileSync(histPath,
      `| ${pose} | ${r.gpuScene ?? '-'} | ${r.gpuSea ?? '-'} | ${r.cpuFrameMs ?? '-'} | ${r.calls} | ${r.triangles} |\n`);
  }
}

/* GPU SEGMENT rows: the flight's sea segments split out - FFT
 * sim, each offscreen pass, the shore map and the caustic bake - because the flight
 * and a still window disagree by 10x on `sea.sim` (10.6-12.2 ms moving vs 0.7-1.1 ms
 * still) and the gate has to compare BOTH windows. Every row is the mean GPU ms of
 * that segment in that window; `main` is the main scene draw. */
const segNames = ['main', 'sea.sim', 'sea.refract', 'sea.reflect', 'sea.shore', 'sea.caustics'];
const segRows = [['flight', json.gpuMs ?? {}]];
for (const [pose, r] of Object.entries(poses)) segRows.push([`still:${pose}`, r.gpuMs ?? {}]);
if (segRows.some(([, g]) => segNames.some((n) => typeof g[n] === 'number'))) {
  const be = `${json.backend?.requested ?? '?'}/${json.backend?.actual ?? '?'}`;
  fs.appendFileSync(histPath, `\n### gpu segments ${date} ${TASK}${resTag} (${RES} ${QUALITY}, backend ${be})\n| window | ${segNames.join(' | ')} |\n|---${'|---'.repeat(segNames.length)}|\n`);
  for (const [window, g] of segRows) {
    fs.appendFileSync(histPath, `| ${window} | ${segNames.map((n) => (typeof g[n] === 'number' ? g[n] : '-')).join(' | ')} |\n`);
  }
}

if (SHOTS || WGSL || FLIGHT_SHOTS) {
  const shotDir = path.join(ROOT, 'bench', 'shots', `${date}_${TASK}${resTag}`);
  fs.mkdirSync(shotDir, { recursive: true });
  /* ONLY the flat files bench.mjs just wrote: the remote shots/ also holds the
   * per-task subdirs other tools (gl_repro_remote.mjs) leave behind, and a bare
   * `rsync -a shots/` pulled that whole tree into every round folder (512 MB per
   * round). The wgsl dump lives in shots/wgsl/, so it travels separately. */
  run('rsync', ['-a', '--exclude', '*/', `${HOST}:${REMOTE}/shots/`, `${shotDir}/`]);
  if (WGSL) run('rsync', ['-a', `${HOST}:${REMOTE}/shots/wgsl/`, `${shotDir}/wgsl/`]);
  console.log(WGSL ? 'shots + wgsl:' : 'shots:', shotDir);
}
if (TRACE) {
  const trDir = path.join(ROOT, 'bench', 'trace');
  fs.mkdirSync(trDir, { recursive: true });
  try {
    run('scp', [...SSH, `${HOST}:${REMOTE}/trace.json`, path.join(trDir, `${date}_${TASK}.json`)]);
    console.log('trace:', path.join(trDir, `${date}_${TASK}.json`));
  } catch {
    console.log('trace: none came back (run died before tracing.stop?)');
  }
}
console.log('wrote', jsonPath);
console.log(JSON.stringify(json));
