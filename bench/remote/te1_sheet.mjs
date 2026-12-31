/* te1_sheet.mjs - runs on the 3060 (TE1 step 2, planner 10:06: "a lab sheet per kind,
 * 1:1, no small tiles"). ONE Chrome boot visits the game once per ez-tree kind with
 * `?real=1&ezSolo=<preset>` - the view filter in render/scatter/treeSystem.ts draws
 * only that kind - and writes a full-resolution PNG per kind.
 * Usage: node te1_sheet.mjs --out <dir> [--pose veg_grove] [--cam <camString>]
 *        [--cams n:x,z,y,yaw,pitch,t|h:n2:...] [--kinds a,b,c] [--solo on|off]
 *        [--arms ez|v1,ez] [--w 1600] [--h 900] [--hold 2600]
 *   `--pose` (the default) boots one of the app's OWN poses, so the framing is the
 *   one the shot rig already judges trees with: `veg_grove` stands in a 202-tree
 *   conifer stand, nearest trunk 6.6 m, eye level. `--cam` overrides it with an
 *   explicit x,z,y,yaw,pitch,tHours, and `--cams` lists SEVERAL named cams (the
 *   before|after cams, `|`-separated `name:cam`). A hand-written cam is easy to
 *   bury in the ground - the first worm cam shot nothing but grass.
 *   `--fit on` (with `--solo on`, the planner's 12:08 "these are not lab sheets -
 *   the kind is 40-150 px tall and the camera looks INTO the sun"): after the boot
 *   the rig asks the page where THAT kind actually stands (`__STRAND.groveDump`),
 *   picks the nearest planted instance, and moves the camera in front of it at eye
 *   level - distance from the plant's OWN planted height so it fills ~60 % of the
 *   frame height - with the sun behind the camera (3/4 off), so the plant is lit
 *   and the meadow in front of it is not a black silhouette. One boot per kind, and
 *   `setPose` (not a reload) does the move, so the instance is already streamed.
 *   `--pose` is then only the SEARCH CENTRE; bushes search from a bush pose.
 *   `--solo off` drops `?ezSolo=`, i.e. the WHOLE grove (the before|after frames);
 *   `--arms v1,ez` boots each cam twice - `v1` = `?ezv1=1` (today's trees) and
 *   `ez` = the default (the ez-tree grove) - so a pair is two boots of the SAME
 *   cam and seed, which is the only honest before|after.
 *   kinds default to ALL FIFTEEN shipped presets (12 trees + bush_1/2/3). A solo
 *   name is matched against BOTH kinds' variant names: `ash_small` is a tree, so
 *   the shrub kind draws nothing, and `bush_1` is a shrub, so the grove draws
 *   nothing - either way the frame carries exactly one kind.
 * Output: <out>/<preset>.png per kind, plus one stdout line per kind
 *   (seconds, tree instances, draw calls, triangles, console errors) and a final
 *   JSON line the driver greps.
 * Invariants: one browser for all kinds (a boot is the slow part), `quality=high`
 * like the goldens, and Chrome is closed on every exit path (shared box).
 * Not a golden: no diff, no retry - this is a review sheet, not an identity gate. */
import fs from 'node:fs';
import path from 'node:path';
import { closeChrome, flag, launchChrome, startStaticServer } from './lib/harness.mjs';

const OUT = flag(process.argv.slice(2), '--out', 'shots/te1');
/** The framing: an app pose name (default) or an explicit cam string. */
const POSE = flag(process.argv.slice(2), '--pose', 'veg_grove');
const CAM = flag(process.argv.slice(2), '--cam', '');
/** `name:x,z,y,yaw,pitch,t|name2:...` - several cams, so one boot-loop covers the
 * whole before|after set (the brief's user cams) without re-shipping dist. */
const CAMS = flag(process.argv.slice(2), '--cams', '')
  .split('|')
  .filter((s) => s !== '')
  .map((s) => {
    const i = s.indexOf(':');
    return i < 0 ? { name: 'cam', cam: s } : { name: s.slice(0, i), cam: s.slice(i + 1) };
  });
if (CAM !== '') CAMS.push({ name: 'cam', cam: CAM });
if (CAMS.length === 0) CAMS.push({ name: POSE, cam: '' });
/** `off` = no `?ezSolo=`, so the frame carries the whole grove (a before|after). */
const SOLO = flag(process.argv.slice(2), '--solo', 'on');
/** The URL arms: `ez` = the default grove, `v1` = `?ezv1=1` (today's trees). */
const ARMS = flag(process.argv.slice(2), '--arms', 'ez').split(',');
/* TE2 (planner 13:26 fix c): the `?shs=` shadow-strength shoot arms, so the planner gets
 * 0.5 (today) | 0.65 | 0.8 in ONE build instead of three. */
const ARM_PARAM = {
  v1: '&ezv1=1', s50: '&shs=0.5', s65: '&shs=0.65', s80: '&shs=0.8',
  /* TE3 (planner 13:26): the before|after arm for the mid/far geometry. `lod0` =
   * `?ezLod=0` = build the near level only, so the far buckets fall back to the rank
   * prefixes we shipped until now; the default arm draws ez-tree's own levels. */
  lod0: '&ezLod=0',
  /* TE3: with the levels un-shipped the default arm IS the prefix cut, so the A/B arm is
   * the one that arms them. `lod0` stays for the runs already published under TE2/TE3. */
  lod1: '&ezLod=1'
};
const KINDS = flag(process.argv.slice(2), '--kinds', [
  'ash_small', 'ash_medium', 'ash_large', 'aspen_small', 'aspen_medium', 'aspen_large',
  'oak_small', 'oak_medium', 'oak_large', 'pine_small', 'pine_medium', 'pine_large',
  'bush_1', 'bush_2', 'bush_3'
].join(',')).split(',');
/** With `--solo off` the URL no longer depends on the kind, so the frame list
 * collapses to ONE frame per (cam, arm) - 12 boots of the same page would be 12
 * identical PNGs and 12 minutes of a shared GPU. */
const FRAMES = SOLO === 'off' ? ['grove'] : KINDS;
const W = Number(flag(process.argv.slice(2), '--w', '1600'));
const H = Number(flag(process.argv.slice(2), '--h', '900'));
const HOLD = Number(flag(process.argv.slice(2), '--hold', '2600'));
/** `on` = frame each kind on its nearest planted instance (see the header). */
const FIT = flag(process.argv.slice(2), '--fit', 'on');
/** The search centre for the shrub kinds - the grove pose has few bushes. */
const BUSH_POSE = flag(process.argv.slice(2), '--bushPose', 'veg_bush');
/** Eye height m, and the vertical share of the frame the plant should fill. */
const EYE_M = 1.6;
/** `on`: print, per grove kind, how many instances the walk packed and their PLANTED
 * height range - the v1-vs-ez scale audit (planner 12:50 fix 2). */
const HEIGHTS = flag(process.argv.slice(2), '--heights', 'off');
const BASE = process.env.TE1_BASE ?? '';

const READY = 'window.__STRAND && !document.getElementById("loader")';
const STREAMED = 'window.__STRAND.info().frame > 150';

fs.mkdirSync(OUT, { recursive: true });
const server = BASE ? null : await startStaticServer({ root: path.join(process.cwd(), 'dist') });
const origin = BASE || server.url.replace(/\/$/, '');
const browser = await launchChrome({
  gpu: 'webgl', angle: 'gl-egl', protocolTimeout: 600_000,
  extra: ['--enable-unsafe-swiftshader']
});

/** Move the camera in front of the nearest planted instance of `kind` (planner
 * 12:08). Everything the decision needs comes from the app: where the plant
 * actually stands and how tall it was PLANTED (variant height x instance scale),
 * the sun direction, the camera's vertical fov and the ground height.
 * Distance: a plant of height h fills ~60 % of the frame when
 * D = (h/2) / tan(0.3 * fov). That is the rule for trees; a 1 m shrub would then
 * sit 1.7 m away with its base out of frame, so shrubs keep the same rule but are
 * clamped close (the brief's "bush ~3 m"). The camera stands on the SUN side of
 * the plant, 30 deg off the azimuth, so the key light comes from behind/aside the
 * camera rather than into the lens (the rejected sheets looked into the sun). */
async function fitToKind(page, kind) {
  const at = await page.evaluate(`window.__STRAND.info()`).catch(() => null);
  if (!at) return 'nofit';
  const dump = await page.evaluate(
    `window.__STRAND.groveDump(${JSON.stringify(kind)}, ${at.camX}, ${at.camZ}, 8)`
  );
  const rows = dump?.rows ?? [];
  if (rows.length === 0) return 'nofound';
  const p = rows[0];
  const h = Math.max(0.4, p.h);
  const fovRad = ((dump.fov || 60) * Math.PI) / 180;
  const fill = (h / 2) / Math.tan(0.3 * fovRad);
  const D = h < 2 ? Math.min(Math.max(fill, 1.6), 3.0) : Math.min(Math.max(fill, 3), 24);
  const sx = dump.sun?.[0] ?? 1;
  const sz = dump.sun?.[2] ?? 0;
  const len = Math.hypot(sx, sz);
  const a = Math.atan2(sz, sx) + 0.52; // 30 deg off the azimuth = 3/4 light
  const cx = p.x + (len > 1e-3 ? Math.cos(a) : 1) * D;
  const cz = p.z + (len > 1e-3 ? Math.sin(a) : 0) * D;
  const [gy, py] = await page.evaluate(
    `(() => [window.__STRAND.heightAt(${cx.toFixed(3)}, ${cz.toFixed(3)}), ` +
    `window.__STRAND.heightAt(${p.x.toFixed(3)}, ${p.z.toFixed(3)})])()`
  );
  const eyeY = gy + EYE_M;
  const lookY = py + h * 0.5; // the crown's middle, so the plant is centred
  const yaw = Math.atan2(-(p.x - cx), -(p.z - cz)); // forward = (-sin yaw, -cos yaw)
  const pitch = Math.atan2(lookY - eyeY, Math.hypot(p.x - cx, p.z - cz));
  // Keep the hour the boot had (the sheet is judged on its light as well as its shape).
  const tHours = dump.tHours ?? 8.4;
  await page.evaluate(
    `window.__STRAND.setPose({ x: ${cx.toFixed(3)}, z: ${cz.toFixed(3)}, y: ${eyeY.toFixed(3)}, ` +
    `yaw: ${yaw.toFixed(4)}, pitch: ${pitch.toFixed(4)}, timeOfDay: ${(tHours / 24).toFixed(5)} })`
  );
  // No hold: the reveal ramp and the cell stream around the NEW camera need live
  // frames; ~70 frames is what the stream takes to settle after a jump.
  await page.waitForFunction(`window.__STRAND.info().frame > ${(at.frame ?? 0) + 70}`,
    { timeout: 60_000 }).catch(() => {});
  return `fit d=${D.toFixed(1)} h=${h.toFixed(1)} n=${rows.length}`;
}

const rows = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  for (const kind of FRAMES) {
    for (const view of CAMS) {
      for (const arm of ARMS) {
        // The file name says what is in the frame: cam, arm, kind - each part only
        // when it varies, so the plain sheet is still `ash_small.png`.
        const parts = [];
        if (CAMS.length > 1) parts.push(view.name);
        if (ARMS.length > 1 || arm !== 'ez') parts.push(arm);
        if (SOLO !== 'off') parts.push(kind);
        const label = parts.join('_') || 'grove';
        const errors = [];
        page.removeAllListeners('pageerror');
        page.removeAllListeners('console');
        page.on('pageerror', (e) => errors.push(`${String(e).slice(0, 110)} @ ${(String(e.stack ?? '').split('\n')[1] ?? '').trim()}`.slice(0, 240)));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
        const t0 = Date.now();
        const framing = view.cam !== ''
          ? `cam=${encodeURIComponent(view.cam)}`
          : `pose=${encodeURIComponent(SOLO !== 'off' && FIT === 'on' && kind.startsWith('bush') ? BUSH_POSE : POSE)}`;
        const solo = SOLO === 'off' ? '' : `&ezSolo=${encodeURIComponent(kind)}`;
        const url = `${origin}/?seed=7&${framing}&quality=high&real=1` +
          `${ARM_PARAM[arm] ?? ''}${solo}`;
        let row = { kind: label, secs: 0, trees: -1, calls: -1, tris: -1, fit: '', heights: '', errors: [] };
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
          await page.waitForFunction(READY, { timeout: 300_000 });
          await page.waitForFunction(STREAMED, { timeout: 180_000 });
          const at0 = await page.evaluate(`window.__STRAND.info()`).catch(() => null);
          if (SOLO !== 'off' && FIT === 'on') {
            row.fit = await fitToKind(page, kind);
          } else if (HOLD > 0) {
            // Trees stream from the cells the walk packs; hold so the sheet is not
            // half a forest. (A fitted sheet does NOT hold: the hold freezes the
            // stream, and the move needs the cells around the new cam to arrive.)
            await page.evaluate(`window.__STRAND.holdAt(${HOLD})`).catch(() => {});
          }
          const stat = await page.evaluate(`(() => {
            const i = window.__STRAND.info();
            return { trees: i.tree?.instances ?? -1, calls: i.calls ?? -1, tris: i.triangles ?? -1 };
          })()`).catch(() => ({ trees: -1, calls: -1, tris: -1 }));
          if (HEIGHTS === 'on') {
            const dump = await page.evaluate(
              `window.__STRAND.groveDump("", ${at0?.camX ?? 0}, ${at0?.camZ ?? 0}, 900)`
            ).catch(() => null);
            const by = new Map();
            for (const r of dump?.rows ?? []) {
              const k = r.name.toLowerCase().replace(/ /g, '_');
              const cur = by.get(k);
              by.set(k, cur
                ? { n: cur.n + 1, lo: Math.min(cur.lo, r.h), hi: Math.max(cur.h, r.h) }
                : { n: 1, lo: r.h, hi: r.h });
            }
            row.heights = [...by.entries()].sort().map(([k, v]) => `${k}:${v.n}x${v.lo.toFixed(1)}-${v.hi.toFixed(1)}m`).join(' ');
          }
          row = { ...row, ...stat, secs: (Date.now() - t0) / 1000 };
          await page.screenshot({ path: path.join(OUT, `${label}.png`) });
        } catch (e) {
          row.errors = [String(e).slice(0, 200)];
          row.secs = (Date.now() - t0) / 1000;
        }
        row.errors = errors.slice(0, 3);
        rows.push(row);
        console.log(`${label}\t${row.secs.toFixed(0)}s\ttrees=${row.trees}\tcalls=${row.calls}` +
          `\t${row.fit}\t${row.heights}\t${row.errors.join(' | ') || 'ok'}`);
      }
    }
  }
} finally {
  await closeChrome(browser);
  if (server) await server.close();
}
console.log(JSON.stringify({ out: OUT, cams: CAMS, arms: ARMS, solo: SOLO, w: W, h: H, hold: HOLD, rows }));
