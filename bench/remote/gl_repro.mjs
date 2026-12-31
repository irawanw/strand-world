/* gl_repro.mjs - RUNS ON THE 3060 BOX; the local side is
 * tools/gl_repro_remote.mjs.
 * Purpose: reproduce the user's DESKTOP conditions, which no harness row covers:
 * ANGLE-OpenGL (`--use-angle=gl-egl`; plain `gl` falls back to SwiftShader on a
 * headless box - the row's `unmaskedRenderer` is the proof), the desktop
 * resolution (2560x1080), vsync ON, and CAMERA MOTION (`?pan=<deg/s>`) - the
 * reported ocean patches "move/flicker with camera motion", so a still pose can
 * never show them.
 * Output: N PNGs of one pose while it pans, plus a JSON with the renderer
 * strings, per-capture yaw, fps samples, and renderer.info per capture.
 * Usage: node gl_repro.mjs --angle gl-egl --res 2560x1080 --pose hill_ocean
 *        --pan 4 --seconds 12 --frames 6 --out shots/repro
 *        [--cam x,z,y,yaw,pitch,tHours]  (replaces --pose with the exact URL cam)
 * Rules (AGENTS 11-01): one Chrome, closed in `finally`; never kill another
 * user's Chrome. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  flag,
  startStaticServer,
  launchChrome,
  closeChrome,
  waitForChurnQuiet,
  openStrandPage,
  waitForFrameAbove,
  settle,
  SETTLE_STREAMS
} from './lib/harness.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const ANGLE = arg('--angle', 'gl-egl');
const [WIDTH, HEIGHT] = arg('--res', '2560x1080').split('x').map(Number);
const POSE = arg('--pose', 'hill_ocean');
const PAN = arg('--pan', '4');
const SECONDS = Number(arg('--seconds', '12'));
const FRAMES = Number(arg('--frames', '6'));
/* "Wait >= 60 frames" means let the app render before
 * ONE capture, not capture 120 frames - streamed tiles, grass and the field
 * bake need the warm-up, and the 120-shot burst ended in a torn (upside-down)
 * last PNG from a capture race. */
const WARMUP = Number(arg('--warmup', '90'));
const OUT = arg('--out', 'shots/repro');
const QUALITY = arg('--quality', 'high');
// Normalized so `--query dan=0` cannot silently glue onto the previous
// parameter ("...gpucheck=1dan=0" parsed as gpucheck, forb stayed ON - 11-03).
const QUERY = (() => {
  const q = arg('--query', '');
  return q ? (q.startsWith('&') || q.startsWith('?') ? q : `&${q}`) : '';
})();
const SEED = arg('--seed', '7');
/** When set, the run targets `?cam=` instead of `?pose=` - the
 * user's exact view, byte-for-byte the URL their HUD Key C produced. */
const CAM = arg('--cam', '');
/** `--probe 0.42,0.70;0.45,0.72` - screen fractions (from
 * top-left) whose sea-plane hit AND the sea's uploaded depth-field bytes at that
 * world point are read back into repro.json (`seaProbes`). Settles GPU-sampled vs
 * CPU-baked depth without any screen->distance guessing. */
const PROBE = arg('--probe', '');
/** `--setpose '{"x":..,"z":..,"yaw":..,"pitch":..,"timeOfDay":..}'`
 * moves the camera AFTER the boot pose settled (y omitted = stand on the ground).
 * The walk-colour test needs three cameras 10 m apart on one world patch without
 * three cold boots. */
const SETPOSE = arg('--setpose', '');
/** `--project '[[x,z],[x,z]]'` - world points whose GROUND position is
 * projected into the final camera (fov 70, YXZ) and written to repro.json as
 * `projects` (u,v screen fractions + depth m), so the analysis crops the same
 * WORLD patch in every frame instead of the same pixels. */
const PROJECT = arg('--project', '');
/** `--hold 600` advances the SIMULATION to exactly step N
 * and freezes it (stepTo+holdAt), so every run of the walk-colour test
 * sees the SAME cloud-shadow phase, wind phase and grass-sway phase. Without
 * it the cloud field drifts between boots and a 40 % patch delta is measured
 * that has nothing to do with the camera (measured 11-04 g5c_userA/B/C). */
const HOLD = Number(arg('--hold', '0'));
/** `--vispatch '35,50'` - instead of trusting --project points (which can
 * land behind a ridge: the 11-04 g5c2 runs projected ABOVE the horizon), march
 * along the camera's ground forward ray and take the FIRST point that is
 * actually visible: line eye->point never below terrain + 0.15. The patch is
 * what the user SEES, so the three walk cams really share a patch. */
const VISPATCH = arg('--vispatch', '');
const SCAN = arg('--scan', '') !== '' || process.argv.includes('--scan');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const log = (...a) => console.error('[repro]', ...a);
/** World -> screen fractions for the app camera (fov 70 vertical, YXZ
 * rotation, looks down -Z). cam = an info() row (camX/Y/Z, camYawRad,
 * camPitchRad). Returns {u,v,depth} with u,v in 0..1 (top-left origin). */
function project(cam, p) {
  const pitch = cam.camPitchRad ?? 0;
  const yaw = cam.camYawRad ?? 0;
  const dx = p.x - cam.camX;
  const dy = p.y - cam.camY;
  const dz = p.z - cam.camZ;
  // Ry(-yaw) Rx(-pitch) applied to the world offset (YXZ camera)
  const cp = Math.cos(pitch);
  const sp = Math.sin(-pitch);
  const y1 = dy * cp - dz * sp;
  const z1 = dy * sp + dz * cp;
  const cy = Math.cos(-yaw);
  const sy = Math.sin(-yaw);
  const x2 = dx * cy + z1 * sy;
  const z2 = -dx * sy + z1 * cy;
  const depth = -z2;
  if (depth <= 0.5) return { u: null, v: null, depth: +depth.toFixed(1) };
  const t = Math.tan((70 * Math.PI) / 360);
  const aspect = WIDTH / HEIGHT;
  return {
    u: +(0.5 + x2 / depth / (2 * t * aspect)).toFixed(4),
    v: +(0.5 - y1 / depth / (2 * t)).toFixed(4),
    depth: +depth.toFixed(1)
  };
}

const server = await startStaticServer({ root: ROOT });

// The box is shared: when another user's GPU work saturates the 3060, our page's
// startup (program links + first tiles) can block the renderer main thread past
// puppeteer's 180 s protocolTimeout, so allow 10 min for the worst wait.
const browser = await launchChrome({
  gpu: 'webgl',
  angle: ANGLE,
  protocolTimeout: 600_000,
  extra: ['--enable-unsafe-swiftshader']
});
fs.mkdirSync(OUT, { recursive: true });
const captures = [];
try {
  // The sink MUST exist before openStrandPage runs: onError fires during the
  // goto, and destructuring it out of that call's result left `consoleErrors`
  // in its TDZ - the first console error threw ReferenceError instead of
  // recording.
  const consoleErrors = [];
  const { page, url } = await openStrandPage(browser, {
    url: server.url,
    query:
      `seed=${SEED}&${CAM ? `cam=${CAM}` : `pose=${POSE}`}` +
      `&pan=${PAN}&quality=${QUALITY}&prof=1&gpucheck=1${QUERY}`,
    viewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
    consoleLevels: ['error'],
    onError: (type, message) =>
      consoleErrors.push(type === 'pageerror' ? `pageerror ${message}` : message),
    waitUntil: 'domcontentloaded',
    gotoTimeout: 120_000
  });
  log('goto', url);
  // The loader node is gone and the first-stream frames exist before any plate.
  await page.waitForFunction(
    'window.__STRAND !== undefined && !document.getElementById("loader")',
    { timeout: 180_000 }
  );
  await waitForFrameAbove(page, 150, 120_000);
  await settle(page, { expression: SETTLE_STREAMS, timeout: 240_000 }).catch((e) =>
    log('settle timeout', String(e.message).slice(0, 120))
  );
  /* The walk-colour recipe, proven on the seed
   * gate. SETPOSE first (a teleport CANNOT be carried across a hold - App
   * clears simHold in setPose), then churn-quiet, resample, quiet, and only
   * then holdAt(N) with N ABOVE the live-step count (~2000-2700 by settle):
   * the synchronous fast-forward lands every run on the EXACT same step and
   * uTime, so clouds/wind/sway AND the grass-atlas colours are pinned.
   * (--hold 400 used to freeze at the wall-clock step - phase drifts; and
   * stepTo(400) on walk_path teleports the player down the path, cancelling
   * setPose: use `?cam=` for the three walk cams, not the scripted walk.) */
  if (SETPOSE !== '') {
    // Move to the test cam and let the stream CONVERGE there - the same
    // predicate, since the ring around the new point is what must be baked.
    const f0 = await page.evaluate('window.__STRAND.info().frame');
    await page.evaluate(`window.__STRAND.setPose(${SETPOSE})`);
    await page.waitForFunction(`window.__STRAND.info().frame > ${f0} + 30`, { timeout: 120_000 });
    await settle(page, { expression: SETTLE_STREAMS, timeout: 240_000 }).catch((e) =>
      log('settle timeout', String(e.message).slice(0, 120))
    );
    log('setpose applied', SETPOSE.slice(0, 90));
  }
  if (HOLD > 0) {
    await waitForChurnQuiet(page, 2500, { timeout: 60_000 }).catch(() =>
      log('churn-quiet timeout')
    );
    await page.evaluate(
      'window.__churnQuiet0 = performance.now(); window.__STRAND.resampleGrass()'
    );
    await waitForChurnQuiet(page, 2500, { timeout: 60_000 }).catch(() =>
      log('resample-quiet timeout')
    );
    await page.evaluate(`window.__STRAND.holdAt(${HOLD})`);
    log('sim held at step', HOLD);
  }
  // Which backend actually came up, and the two extensions the float-target
  // suspect needs (a LINEAR-filtered float texture is black without them).
  const adapter = await page.evaluate(`(() => {
    const c = document.querySelector('canvas');
    const gl = c && (c.getContext('webgl2') || null);
    const dbg = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return {
      unmaskedRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
      unmaskedVendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null,
      floatLinear: !!(gl && gl.getExtension('OES_texture_float_linear')),
      halfFloatLinear: !!(gl && gl.getExtension('OES_texture_half_float_linear')),
      colorBufferFloat: !!(gl && gl.getExtension('EXT_color_buffer_float'))
    };
  })()`).catch(() => null);

  // warm-up first: N frames before the fps window and the captures.
  if (WARMUP > 0) {
    await page.evaluate(
      `(async (n) => { await new Promise((res) => {
        let k = 0;
        const f = () => (++k >= n ? res() : requestAnimationFrame(f));
        requestAnimationFrame(f);
      }); })(${WARMUP})`
    );
  }
  // fps over the whole window, then N evenly spaced PNGs while the pan runs.
  const fps = await page.evaluate(
    `(async (ms) => {
      const t = [];
      const start = performance.now();
      let last = start;
      await new Promise((res) => {
        const f = () => {
          const n = performance.now();
          t.push(n - last);
          last = n;
          if (n - start < ms) requestAnimationFrame(f); else res();
        };
        requestAnimationFrame(f);
      });
      t.sort((a, b) => a - b);
      const q = (p) => +t[Math.min(t.length - 1, Math.floor(t.length * p))].toFixed(2);
      return { frames: t.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), worst: +t[t.length - 1].toFixed(2) };
    })(${SECONDS * 1000})`
  );

  // The sea-plane readback, once, while the camera sits at the target cam.
  const seaProbes =
    PROBE === ''
      ? []
      : await page.evaluate(
          `(async (pairs) => pairs.map(([u, v]) => ({ u, v, r: window.__STRAND.seaProbe(u, v) })))(${JSON.stringify(
            PROBE.split(';')
              .filter(Boolean)
              .map((s) => s.split(',').map(Number))
          )})`
        );
  // The terrain pool-aliasing tile audit, once at the target cam.
  const tileScan = SCAN ? await page.evaluate('window.__STRAND.terrainScan()') : null;
  /* Project the named world points with the LANDED camera. y = ground + 1 m
   * so the patch sits on the visible surface, not inside the slope. */
  let projects = [];
  if (PROJECT !== '') {
    const pts = await page.evaluate(
      `(async (pairs) => pairs.map(([x, z]) => ({ x, z, y: window.__STRAND.heightAt(x, z) + 1.0 })))(${JSON.stringify(
        PROJECT.split(';').filter(Boolean).map((s) => s.split(',').map(Number))
      )})`
    );
    const cam = await page.evaluate('window.__STRAND.info()');
    projects = pts.map((p) => ({
      world: [+p.x.toFixed(1), +p.y.toFixed(2), +p.z.toFixed(1)],
      ...project(cam, p)
    }));
  }
  /* Visible-patch mode - march the ground forward ray from the LANDED
   * cam, take the first visible ground point past each target distance, then
   * project those (same code path as --project). */
  if (VISPATCH !== '') {
    const targets = VISPATCH.split(',').map(Number);
    const found = await page.evaluate(
      `(async (targets) => {
        const s = window.__STRAND;
        const info = s.info();
        const fx = -Math.sin(info.camYawRad), fz = -Math.cos(info.camYawRad);
        const ex = info.camX, ey = info.camY, ez = info.camZ;
        const visible = (x, z) => {
          const hx = x - ex, hz = z - ez, hy = s.heightAt(x, z) + 0.3 - ey;
          const len = Math.hypot(hx, hz);
          for (let t = 1.0; t < len - 1.0; t += 1.0) {
            const f = t / len;
            if (s.heightAt(ex + hx * f, ez + hz * f) > ey + hy * f + 0.15) return false;
          }
          return true;
        };
        const out = [];
        for (const target of targets) {
          let hit = null;
          for (let d = 8; d <= 140; d += 0.5) {
            if (d < target) continue;
            const x = ex + fx * d, z = ez + fz * d;
            if (visible(x, z)) { hit = { x, z, y: s.heightAt(x, z) + 0.3, d }; break; }
          }
          out.push(hit);
        }
        return out;
      })(${JSON.stringify(targets)})`
    );
    const cam = await page.evaluate('window.__STRAND.info()');
    projects = found
      .filter(Boolean)
      .map((p) => ({
        world: [+p.x.toFixed(1), +p.y.toFixed(2), +p.z.toFixed(1)],
        ...project(cam, p)
      }));
    log('vispatch', JSON.stringify(projects.map((p) => p.world)));
  }
  const stepMs = Math.max(150, Math.round((SECONDS * 1000) / FRAMES));
  for (let i = 0; i < FRAMES; i++) {
    const info = await page.evaluate('window.__STRAND.info()');
    const file = path.join(OUT, `${CAM ? 'cam' : POSE}_pan${PAN}_${String(i).padStart(2, '0')}.png`);
    await page.screenshot({ path: file });
    captures.push({
      file: path.basename(file),
      // The FULL landed camera, so a `--cam` run can be checked against the pose
      // table / a pasted URL without opening the PNG.
      cam: [+info.camX.toFixed(1), +info.camY.toFixed(1), +info.camZ.toFixed(1)],
      pitchRad: info.camPitchRad,
      yawDeg: +((info.camYawRad ?? 0) * 180 / Math.PI).toFixed(2),
      calls: info.calls,
      triangles: info.triangles,
      tiles: info.tiles ? { total: info.tiles.total, baked: info.tiles.baked, pending: info.tiles.pending } : null,
      // The ground material pack state - 'packed' or 'fallback' + reason, so a
      // flat-brown plate traces to a missing pack instead of a shader/upload bug.
      mat: info.mat ?? null,
      // The near lattice bake/draw state (visible=false => never drew).
      grassNear: info.grassNear ?? null,
      // The grass system's own numbers at the cam -
      // patches streamed, patches drawn, blades drawn, and what the eye stands in.
      grass: info.grass
        ? {
            patches: info.grass.patches,
            drawn: info.grass.drawn,
            blades: info.grass.blades,
            densityMean: info.grass.densityMean,
            cover: info.grass.cover
          }
        : null,
      // The forb streaming state (visible/agl/plants/instanceCount)
      // - a missing/hidden field must be readable without opening the PNG.
      forb: info.forb ?? null,
      pendingUploads: info.pending ?? null,
      blackPct: null
    });
    log('shot', file, `calls=${info.calls}`);
    await new Promise((r) => setTimeout(r, stepMs));
  }

  const out = {
    angle: ANGLE,
    res: `${WIDTH}x${HEIGHT}`,
    pose: CAM === '' ? POSE : null,
    cam: CAM === '' ? null : CAM,
    seconds: SECONDS,
    frames: fps,
    adapter,
    consoleErrors: consoleErrors.length,
    errorText: consoleErrors.slice(0, 8),
    captures,
    seaProbes,
    projects,
    tileScan
  };
  fs.writeFileSync(path.join(OUT, 'repro.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
} finally {
  await closeChrome(browser);
  await server.close().catch(() => undefined);
}
