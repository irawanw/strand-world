/* shotCapture.mjs — the still-pose plate block of the 3060 bench.
 * Purpose: for each requested pose, settle the streams (optionally freeze the sim),
 * write the plate(s), and collect the `info()` gate state that travels with the PNG.
 * Inputs: the page, pose list and pose expression, the bench convergence predicate,
 * the output dir, the landed `backend`, the freeze/teleport options, and a logger.
 * Outputs: an array of per-pose gate rows (`shotInfo`); the PNGs are side effects.
 * Invariants: WebGPU plates come from the app readback (a headless WebGPU canvas is
 * not composited), WebGL from page.screenshot; a failed settle is logged, not fatal;
 * a freeze waits for churn to persist quiet before `holdAt`, so two runs land on the
 * same sim step.
 * How to change safely: a new per-plate field goes in the final evaluate; a new
 * settle stage goes between CONVERGED and the freeze. */
import fs from 'node:fs';
import path from 'node:path';
import { churnQuietExpr } from './page.mjs';
import { savePng } from './capture.mjs';

/** Freeze the simulation at `step` after the cover churn has drained. */
async function settleAndFreeze(page, step, pose, log) {
  /* SETTLE FIRST, THEN FREEZE. holdAt freezes every step-driven system, so a field
   * not settled at the freeze moment stays stale in the plate. The churn counters
   * publish once a second, so require quiet to persist 2.5 s (longer than one
   * publish window); setPose resets the timer. */
  await page
    .waitForFunction(churnQuietExpr(2500), { timeout: 30000, polling: 500 })
    .catch(() => log('churn-quiet timeout at', pose));
  /* Re-sample every cached patch from the now-baked CPU tiles and wait for that
   * rebuild to drain too, so atlas colours do not depend on worker arrival order.
   * Reset the quiet marker WITH the bump, or the wait could read the previous
   * quiet window and freeze before the rebuild churn is published. */
  await page.evaluate(
    'window.__churnQuiet0 = performance.now(); window.__STRAND.resampleGrass()'
  );
  await page
    .waitForFunction(churnQuietExpr(2500), { timeout: 60000, polling: 500 })
    .catch(() => log('resample-quiet timeout at', pose));
  await page.evaluate(`window.__STRAND.holdAt(${step})`);
}

/** Capture every requested pose; returns the per-pose gate rows. */
export async function captureShotPoses({
  page,
  poses,
  poseExpr,
  converged,
  dir,
  backend,
  log,
  shotStep = 0,
  teleAway = '',
  teleAwayS = 20,
  teleBackS = 10,
  dupShots = false
}) {
  fs.mkdirSync(dir, { recursive: true });
  const shotInfo = [];
  for (const pose of poses) {
    await page.evaluate(`window.__STRAND.setPose(${poseExpr(pose)})`);
    await page
      .waitForFunction(converged, { timeout: 15000 })
      .catch(() => log('converge timeout at', pose));
    if (shotStep > 0) await settleAndFreeze(page, shotStep, pose, log);
    if (teleAway) {
      await page.evaluate(`window.__STRAND.setPose('${teleAway}')`);
      await page.evaluate((t) => new Promise((r) => setTimeout(r, t)), teleAwayS * 1000);
      await page.evaluate(`window.__STRAND.setPose(${poseExpr(pose)})`);
      await page.evaluate((t) => new Promise((r) => setTimeout(r, t)), teleBackS * 1000);
      log(`tele: away ${teleAway} ${teleAwayS}s, back ${pose} ${teleBackS}s, live`);
    }
    await page.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    await savePng(page, backend, path.join(dir, `${pose}.png`));
    /* --dup re-shoots the SAME frozen state ~60 frames later. A diff between
     * <pose>.png and <pose>_b.png is per-frame input leaking into the plate (a clock
     * or dither the freeze does not pin); equality means the run-to-run drift is
     * state fixed before the freeze. */
    if (dupShots) {
      await page.evaluate((t) => new Promise((r) => setTimeout(r, t)), 1000);
      await savePng(page, backend, path.join(dir, `${pose}_b.png`));
    }
    shotInfo.push(await readShotInfo(page, pose));
  }
  for (const s of shotInfo) {
    log(
      `tiles @${s.pose}: total ${s.tiles?.total} baked ${s.tiles?.baked} pending ` +
        `${s.tiles?.pending} queued ${s.tiles?.queued} oldest ${s.tiles?.oldestPendingMs} ms ` +
        `pool ${s.tiles?.poolPending}/${s.tiles?.poolSlots} ` +
        `done ${s.tiles?.poolCompleted}/${s.tiles?.poolDispatched} ` +
        `spawned ${s.tiles?.spawned} (lru ${s.tiles?.dropLru} cancel ${s.tiles?.dropCancel}) ` +
        JSON.stringify(s.tiles?.byLevel ?? {})
    );
  }
  log('shots written to', dir);
  return shotInfo;
}

/** Read the gate state that travels with one plate. */
async function readShotInfo(page, pose) {
  return JSON.parse(
    await page.evaluate(`(() => {
      const i = window.__STRAND.info();
      return JSON.stringify({
        pose: ${JSON.stringify(pose)},
        // which backend drew the plate: a WebGL plate must never pass as WebGPU
        backend: i.gpuBackend.actual,
        camX: +i.camX.toFixed(1),
        camZ: +i.camZ.toFixed(1),
        calls: i.calls,
        triangles: i.triangles,
        seaInRange: i.seaMesh.seaInRange,
        gridTris: i.seaMesh.gridTris,
        refractionDrawn: i.seaMesh.refractionDrawn,
        reflectionDrawn: i.seaMesh.reflectionDrawn,
        refractionMs: +i.seaMesh.refractionMs.toFixed(2),
        reflectionMs: +i.seaMesh.reflectionMs.toFixed(2),
        // What each pass drew on its last rendered frame. The passes take turns
        // (passesAlternate), so one pair can be one frame older than the other;
        // both are the current content, which is what the gate reads.
        refractCalls: i.seaMesh.refractionCalls,
        refractTris: i.seaMesh.refractionTris,
        reflectCalls: i.seaMesh.reflectionCalls,
        reflectTris: i.seaMesh.reflectionTris,
        seaMs: +i.seaMesh.updateMs.toFixed(2),
        // What the eye is standing in: the near-tier slots that survive
        // density x field x mask per m^2, and the grass group's share of the
        // MAIN-pass triangles.
        grassCover: i.grass
          ? {
              density: +i.grass.cover.density.toFixed(3),
              slotsPerM2: +i.grass.cover.bladesPerM2.toFixed(1),
              meanHeightM: +i.grass.cover.meanHeightM.toFixed(3),
              coverIndex: +i.grass.cover.coverIndex.toFixed(2),
              // Cover-rebuild counters with the plate: a settled still field must
              // read 0 0 0 0 / frontier 0.
              churn: [i.grass.buildsPerS, i.grass.evictionsPerS, i.grass.resamplesPerS, i.grass.rebuildsPerS].map((n) => (+n).toFixed(1)).join(' ') + ' f' + i.grass.frontier,
              noColour: i.grass.noColour
            }
          : null,
        grassTris: (i.tris?.byGroup?.find(([g]) => g === 'grass') ?? [null, 0])[1],
        // The tile-stream census AT SHOT TIME: a plate whose quads are tiles in
        // different bake states shows it here; all-baked means the quads come from
        // the shading, not from streaming.
        tiles: i.tiles
          ? {
              total: i.tiles.total,
              baked: i.tiles.baked,
              pending: i.tiles.pending,
              queued: i.tiles.queued,
              oldestPendingMs: i.tiles.oldestPendingMs,
              queuedResults: i.tiles.queuedResults,
              poolPending: i.tiles.poolPending,
              poolSlots: i.tiles.poolSlots,
              poolDispatched: i.tiles.poolDispatched,
              poolCompleted: i.tiles.poolCompleted,
              spawned: i.tiles.spawned,
              dropLru: i.tiles.dropLru,
              dropCancel: i.tiles.dropCancel,
              byLevel: i.tiles.byLevel
            }
          : null
      });
    })()`)
  );
}
