/* shots.mjs — headless shot harness (AGENTS.md "Testing").
 * Purpose: render every pose in tools/poses.json through SwiftShader Chrome
 * and emit shots/latest/<pose>.png + report.json (console errors,
 * renderer.info, image stats, diff vs shots/prev, plus the R2 flash check on the
 * moving poses).
 * Flow: serve dist/ -> for each pose: goto ?seed&pose&quality=low ->
 *       await window.__STRAND.ready (never a fixed delay) -> screenshot ->
 *       info() -> stats -> diff vs prev.
 * Invariants: exactly one Chrome instance, killed on any exit path; port 0 =
 * OS-assigned; prev run is moved (not copied) before the new run.
 * How to change safely: keep the __STRAND.ready gate; add poses in
 * poses.json, not here. A pose with "frames": [s0, s1, ...] captures one
 * shot per listed simulation-step milestone (scripted walk sequences).
 * STRAND_POSE_ONLY="wide,vista" runs only those poses and leaves the rest of
 * shots/latest in place (camera re-siting; that report covers the filtered set
 * only, so finish the task with an unfiltered run). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { startServer } from './serve.mjs';
// GPU flags: one source for shots and benches (see bench/remote/chrome-flags.mjs).
import { chromeArgs, LAUNCH_COMMON, SWIFTSHADER } from '../bench/remote/chrome-flags.mjs';
// The convergence predicate is shared with the remote probes.
import { CONVERGED } from '../bench/remote/lib/page.mjs';
import { stats, diff, cropZoom } from './imgstats.mjs';
import { checkFlashes } from './flash_check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = path.join(process.env.HOME ?? '', '.cache/puppeteer/chrome/linux-156.0.8078.47/chrome-linux64/chrome');
const SEED = process.env.STRAND_SEED ?? '7';
const QUALITY = process.env.STRAND_QUALITY ?? 'low';
const VIEWPORT = { width: 1280, height: 720, deviceScaleFactor: 1 };
/* Hard gate: the terrain mesh drawn under the eye must sit on the CPU
 * height field H(x,z) that the player walks on. A larger gap means the camera
 * is inside or under a mesh - the "wall" symptom of the old walk_path_4 shot. */
const HEIGHT_AGREEMENT_M = 0.2;
/* Hard gate: poses flagged groundBelow look level at near terrain, so
 * the bottom quarter of the frame must be ground. Sky-coloured pixels there
 * are the signature of the sea-level frustum sphere culling mountain nodes.
 * The reference colour is the frame's top-left pixel (see imgstats.mjs), so
 * flag ONLY poses whose top edge is sky: terrain_edge is pitched -15 deg into a
 * hillside and `top` looks straight down, and each would report its own slope
 * as missing ground. The same rule excludes a macro pose (veg_moss_near sits
 * 0.45 m over a grass patch): its top edge is a blade, so the reference becomes
 * blade-tan and every pale blade in the lower frame reports as missing ground. */
const GROUND_SKY_MAX_PCT = 2;
/* Hard gate: the worst shading discontinuity across the shared edges
 * of the drawn terrain partition, measured on the CPU from the very normal
 * buffers the GPU samples. Above this, LOD seams read as lines on the ground -
 * what the user reported as "a line for each plane". */
const SEAM_MAX_DEG = 2;
/* Hard gate (P2.0b2b): the worst screen-space staircase tooth of the drawn
 * lattice - half the lattice second difference over the distance to that cell,
 * in pixels on the shot camera. Above this the staircase on a steep flank reads
 * as a sawtooth silhouette, which shows on the ridges. The
 * metre-per-cell form (rows[].perCell) is deliberately NOT gated: on a smooth
 * surface the second difference is curvature * step^2, so it grows with the LOD
 * level on its own and says nothing about what is visible. */
const ALIAS_MAX_PX = 6;
/* Hard gate: the sky must actually be drawn. An undrawn or clipped dome
 * leaves the black canvas clear, and since the sky detector samples the top-left
 * pixel it then calls the whole sky region "sky" at zero luminance - blackPct
 * tracks skyPct. Even the darkest night horizon (linear 0.020,0.032,0.075)
 * encodes far above the 0.02 black floor, so a real sky never trips this. */
const SKY_COVERAGE_MIN_PCT = 5;
const SKY_BLACK_MAX_RATIO = 0.9;
/* CONVERGED (the page expression true only on a converged frame, well inside
 * the 0.05 m height bar) is imported so the shot harness and the remote probes
 * cannot drift apart. */
/** Frames that broke a hard gate; the run exits non-zero if this is not empty. */
const failures = [];

/** STRAND_POSE_ONLY narrows the run; empty runs every pose. */
const ONLY = (process.env.STRAND_POSE_ONLY ?? '').split(',').filter(Boolean);
// User rule 10-31: shoot only the poses of the task at hand (the full matrix is
// ~56 png and, on SwiftShader, 30+ min). STRAND_FULL=1 only when explicitly requested.
/** `--cam x,z,y,yaw,pitch,tHours` (or STRAND_CAM=...) shoots ONE
 * plate at the exact URL camera instead of a named pose - the user's pasted view,
 * byte-for-byte reproducible. It replaces the pose list, like STRAND_POSE_ONLY. */
const CAM =
  process.env.STRAND_CAM ||
  (process.argv.includes('--cam') ? (process.argv[process.argv.indexOf('--cam') + 1] ?? '') : '');
if (!CAM && !ONLY.length && process.env.STRAND_FULL !== '1') {
  console.error('shots: set STRAND_POSE_ONLY=<poses for this task> (full matrix needs STRAND_FULL=1)');
  process.exit(2);
}
const allPoses = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/poses.json'), 'utf8'));
const poses = CAM
  ? [{ name: 'cam', cam: CAM }]
  : ONLY.length ? allPoses.filter((p) => ONLY.includes(p.name)) : allPoses;
if (!poses.length) throw new Error(`STRAND_POSE_ONLY matched no pose: ${ONLY.join(',')}`);
const latest = path.join(ROOT, 'shots/latest');
const prev = path.join(ROOT, 'shots/prev');

if (ONLY.length === 0) {
  fs.rmSync(prev, { recursive: true, force: true });
  if (fs.existsSync(latest)) fs.renameSync(latest, prev);
}
fs.mkdirSync(latest, { recursive: true });

/* STRAND_GPU: '1' = real GPU on the WebGL path (the default, shipped path),
 * 'webgpu' = real GPU on the WebGPU path (`?gpu=webgpu`, WG migration), unset =
 * SwiftShader. The flag set for each comes from bench/remote/chrome-flags.mjs. */
const GPU_MODE = process.env.STRAND_GPU === 'webgpu' ? 'webgpu' : process.env.STRAND_GPU === '1' ? 'webgl' : null;
const BACKEND_QUERY = GPU_MODE === 'webgpu' ? '&gpu=webgpu' : '';
console.log(`renderer: ${GPU_MODE ? `GPU (Vulkan, ${GPU_MODE})` : 'SwiftShader (CPU)'}`);
const server = await startServer({ root: path.join(ROOT, 'dist'), port: 0 });
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  // SwiftShader is a CPU rasteriser: the heaviest poses (rain over the FFT sea)
  // need minutes for one 1080p frame, and puppeteer's default cut the capture with
  // "Page.captureScreenshot timed out" while the page itself was healthy.
  protocolTimeout: 900_000,
  // STRAND_GPU=1 (set by tools/shots-gpu.sh, which hides every other GPU) renders
  // on a real GPU through ANGLE/Vulkan: seconds per pose instead of minutes; the flag
  // set itself lives in bench/remote/chrome-flags.mjs, the ONE place the GPU flags are
  // written (WebGL shots and benches cannot drift apart, and the
  // WebGPU set is not a drive-by edit). No GPU free -> SwiftShader, CPU WebGL.
  args: GPU_MODE ? chromeArgs(GPU_MODE) : [...LAUNCH_COMMON, ...SWIFTSHADER]
});

const report = { seed: Number(SEED), quality: QUALITY, generatedAt: new Date().toISOString(),
  viewport: VIEWPORT, poses: [] };

try {
  const page = await browser.newPage();
  await page.setViewport(VIEWPORT);
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e.message ?? e)));
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  for (const pose of poses) {
    consoleErrors.length = 0;
    // "query": "veg=test" in poses.json appends extra URL params (a shoot
    // the frozen 60 m patch as well as the streaming world).
    const url =
      `${server.url}?seed=${SEED}&${pose.cam ? `cam=${pose.cam}` : `pose=${pose.name}`}&quality=${QUALITY}${BACKEND_QUERY}` +
      (pose.query ? `&${pose.query}` : '') +
      // STRAND_QUERY="detail=400" appends the same params to every pose (A/B runs)
      (process.env.STRAND_QUERY ? `&${process.env.STRAND_QUERY}` : '');
    await page.goto(url, { waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction('window.__STRAND !== undefined', { timeout: 60000 });
    await page.evaluate('window.__STRAND.ready');
    // settle two rAFs so the capture shows the frame that resolved ready
    await page.evaluate(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'
    );
    // Converged frame (P1.6b gate): every budgeted upload has landed, no
    // request is running, the partition has no holes, and the drawn mesh under
    // the eye sits on the CPU height field. Capturing earlier shows a
    // half-built quadtree: the eye on a coarse node, metres away from H.
    await page.waitForFunction(CONVERGED, { timeout: 120000 });
    // sequence poses carry "frames": [simStep,...]; capture one shot per milestone
    const frames =
      Array.isArray(pose.frames) && pose.frames.length > 0
        ? pose.frames.map((step, i) => ({ step, name: `${pose.name}_${i}` }))
        : [{ step: null, name: pose.name }];
    for (const frame of frames) {
      if (frame.step !== null) {
        // Deterministic milestone: step the sim synchronously to exactly this
        // FIXED_DT step, then let the LOD stream converge at that position.
        // Capturing mid-stream would put the eye on a coarse node (mesh != H):
        // a transient of a moving camera, not a surface bug.
        await page.evaluate(`window.__STRAND.stepTo(${frame.step})`);
        await page.waitForFunction(CONVERGED, { timeout: 120000 });
      }
      const info = await page.evaluate('window.__STRAND.info()');
      const hErr = info.heightErr;
      if (!(hErr < HEIGHT_AGREEMENT_M)) {
        failures.push(`${frame.name}: mesh/H mismatch ${hErr} m (>= ${HEIGHT_AGREEMENT_M} m)`);
      }
      const file = `${frame.name}.png`;
      await page.screenshot({ path: path.join(latest, file) });
      const s = stats(path.join(latest, file));
      // "crop": 2 in poses.json writes <pose>_crop.png, the bottom-centre 2x zoom the
      // section 12 close-up gate is judged on.
      if (pose.crop) {
        s.crop = `${frame.name}_crop.png`;
        cropZoom(path.join(latest, file), path.join(latest, s.crop), pose.crop);
      }
      // Ground gate: a pose flagged groundBelow looks level over
      // terrain that must fill the bottom of the frame; sky-coloured pixels
      // down there mean the frustum cull deleted a band that exists. Only
      // meaningful for pitch-0 poses over near ground, hence the flag: a high
      // or pitched camera sees sky-tinted fog there and is not a cull test.
      if (pose.groundBelow && s.skyBelowPct > GROUND_SKY_MAX_PCT) {
        failures.push(
          `${frame.name}: ${s.skyBelowPct}% sky in the bottom quarter ` +
            `(>= ${GROUND_SKY_MAX_PCT}%) - ground missing below the horizon line`
        );
      }
      if (s.skyPct > SKY_COVERAGE_MIN_PCT && s.blackPct >= s.skyPct * SKY_BLACK_MAX_RATIO) {
        failures.push(
          `${frame.name}: sky region is black (${s.blackPct}% black of ${s.skyPct}% sky) ` +
            `- the dome is not drawn (missing scene.add, clipped, or NaN)`
        );
      }
      const seam = info.seam;
      if (seam && seam.edges > 0 && seam.maxSeamDeg > SEAM_MAX_DEG) {
        failures.push(
          `${frame.name}: LOD seam ${seam.maxSeamDeg.toFixed(2)} deg over ` +
            `${seam.edges} shared edges (>= ${SEAM_MAX_DEG} deg) - ring lines visible`
        );
      }
      const alias = info.alias;
      if (alias && alias.rows.length > 0 && alias.worstPx > ALIAS_MAX_PX) {
        failures.push(
          `${frame.name}: lattice alias ${alias.worstPx} px on level ` +
            `${alias.worstLevel} (>= ${ALIAS_MAX_PX} px) - crest sawtooth`
        );
      }
      const prevFile = path.join(prev, file);
      const d = fs.existsSync(prevFile) ? diff(path.join(latest, file), prevFile) : { diffPct: null };
      report.poses.push({ name: frame.name, file, consoleErrors: [...consoleErrors], info, stats: s, ...d });
      console.log(
        `pose ${frame.name} calls=${info.calls} tris=${info.triangles} camY=${info.camY} ` +
        `holes=${info.holes} inflight=${info.inFlight} hErr=${hErr} ` +
        `seam=${seam ? seam.maxSeamDeg.toFixed(2) : 'n/a'}/${seam ? seam.rawSeamDeg.toFixed(1) : '?'}deg ` +
        `alias=${alias ? `${alias.worstPx}px/L${alias.worstLevel}` : 'n/a'} ` +
        // the cost gate: worst fetches/pixel the config allows (full band table in
        // report.json under info.groundFetch)
        `fetch=${String(info.groundFetch ?? 'n/a').split('|')[0].trim()} ` +
        `black=${s.blackPct}% white=${s.whitePct}% sky=${s.skyPct}% skyLow=${s.skyBelowPct}% ` +
          `err=${consoleErrors.length} diff=${d.diffPct ?? 'n/a'}`
      );
    }
  }
} finally {
  await browser.close().catch(() => {});
  await server.close();
}

/* The R2 gate (T0b): a moving camera must change like a walk, not like a
 * re-bake, so every multi-frame pose is judged frame to frame. */
const flash = checkFlashes(report, latest);
for (const l of flash.lines) console.log(l);
failures.push(...flash.failures);

report.failures = failures;
fs.writeFileSync(path.join(latest, 'report.json'), JSON.stringify(report, null, 2));
console.log('wrote', path.join(latest, 'report.json'));

if (failures.length > 0) {
  console.error(`SHOT FAILURES (${failures.length}):\n` + failures.join('\n'));
  process.exitCode = 1;
}
