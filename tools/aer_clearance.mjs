/* aer_clearance.mjs - audit an AERIAL cam against the ground it flies over.
 *
 * Why (R2 FIX.1b, executor 11-12 13:45). docs/realism/R2_FIX.md FIX.1 gates the aerial
 * look at "the same xy, z 60 and z 120" as the user's aer1. That cam row was written
 * assuming flat ground under the eye; the world is a ridge. On the SHIPPED field the
 * ground under (-2023.4, -4384.1) is 164.3 m, so y 60 and y 120 are 104 m and 44 m
 * INSIDE the hill: aer2 rendered no plate at all and aer3's plate was 213/218 luminance
 * haze with no ground pixel (bench/review/rl2fix1/aer3_*.png). Every aerial number we
 * reported for those two cams measured fog inside a mountain.
 *
 * Purpose: read a cams JSON (the tools/aer*_cam.json shape: [{name, cam}]) and print,
 * per cam, the three numbers the aerial work actually depends on:
 *   ground  - heightAt(x, z) on the field the blades stand on (createField + the DEM
 *             window, the same entry the app and the card system use: tools/demField.mjs)
 *   clr     - camera y minus that ground, i.e. the quantity uAir is built from
 *   uAir    - smoothstep(AIR_FADE_V1.nearM, farM, clr), read from the real config
 * plus a march along the view ray, because a cam can clear its own xz and still look
 * INTO the hill: the ray goes under the ground ahead and the plate is a 10 m wall.
 * `--clear 60,120` prints a corrected cam string per input cam: the same x, z, yaw,
 * pitch and hour, with y lifted to that ground clearance (the definition the gate
 * should carry - "60 m above the ground", not "60 m above sea level").
 *
 * Usage: node tools/aer_clearance.mjs [cams.json] [--clear 60,120] [--march 600]
 *        node tools/aer_clearance.mjs --cam "-2023.4,-4384.1,174.6,2.56,-0.6625,8.40"
 * Outputs: stdout only. No GPU, no browser, no writes.
 *
 * How to change safely: the pose convention is `x,z,y,yaw,pitch,tHours` with
 * `camera.rotation.set(pitch, yaw, 0)` in YXZ (src/core/config.ts:26), so the view
 * forward is (-sin(yaw)cos(pitch), sin(pitch), -cos(yaw)cos(pitch)) - three.js cameras
 * look down their -Z and a NEGATIVE pitch looks down. Do not swap in a cheaper height
 * source (the macro lattice is 16 m cells and misses the crest the cam flies over). */
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';

import { loadField } from './demField.mjs';

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const has = (name) => argv.includes(`--${name}`);

/** smoothstep, the same clamp-and-curve as src/core/math.ts. */
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Read the fade's real numbers so this audit cannot drift from the config. */
const vs = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const airCfg = await vs.ssrLoadModule('/src/config/grass/air.ts');
await vs.close();
const AIR = airCfg.AIR_FADE_V1;

const { field } = await loadField(7);

/** `x,z,y,yaw,pitch,tHours` -> the pieces this tool needs. */
function parseCam(s) {
  const p = s.split(',').map(Number.parseFloat);
  if (p.length !== 6 || p.some((n) => !Number.isFinite(n))) throw new Error(`bad cam: ${s}`);
  return { x: p[0], z: p[1], y: p[2], yaw: p[3], pitch: p[4], tHours: p[5] };
}

/** March the view ray and say where the ground is relative to it. */
function march(c, maxM) {
  const cp = Math.cos(c.pitch);
  const f = { x: -Math.sin(c.yaw) * cp, y: Math.sin(c.pitch), z: -Math.cos(c.yaw) * cp };
  let firstHit = NaN; // first step whose eye is BELOW the ground ahead of it
  let firstClear = NaN; // ...and the first step back above it
  let minClr = Infinity;
  let minAt = 0;
  const startClr = c.y - field.heightAt(c.x, c.z);
  for (let d = 5; d <= maxM; d += 5) {
    const clr = c.y + f.y * d - field.heightAt(c.x + f.x * d, c.z + f.z * d);
    if (clr < minClr) {
      minClr = clr;
      minAt = d;
    }
    if (!Number.isFinite(firstHit) && clr < 0) firstHit = d;
    if (Number.isFinite(firstHit) && !Number.isFinite(firstClear) && clr >= 0) firstClear = d;
  }
  return { startClr, firstHit, firstClear, minClr, minAt };
}

const cams = has('cam')
  ? [{ name: 'cam', cam: flag('cam', '') }]
  : JSON.parse(await readFile(argv[0] ?? 'tools/aer_cams.json', 'utf8'));
const targets = flag('clear', '')
  .split(',')
  .map((s) => Number.parseFloat(s.trim()))
  .filter(Number.isFinite);
const maxM = Number.parseFloat(flag('march', '600'));

console.log(
  `uAir = smoothstep(${AIR.nearM}, ${AIR.farM}, camY - groundY)  ` +
    `(src/config/grass/air.ts)   march ${maxM} m`
);
for (const entry of cams) {
  const c = parseCam(entry.cam);
  const g = field.heightAt(c.x, c.z);
  const clr = c.y - g;
  const m = march(c, maxM);
  const bad = clr < AIR.nearM || (Number.isFinite(m.firstHit) && m.firstHit <= 40);
  console.log(
    `\n${entry.name}: cam ${entry.cam}${bad ? '   *** NOT A FLY CAM ***' : ''}\n` +
      `  ground under cam ${g.toFixed(1)} m   clearance ${clr.toFixed(1)} m   ` +
      `uAir ${smoothstep(AIR.nearM, AIR.farM, clr).toFixed(3)}\n` +
      `  view ray: ${
        Number.isFinite(m.firstHit)
          ? `dips below ground at ${m.firstHit} m` +
            (Number.isFinite(m.firstClear) ? `, clears again at ${m.firstClear} m` : ' and stays under it')
          : 'stays above ground'
      }, worst clearance ${m.minClr.toFixed(1)} m at ${m.minAt} m`
  );
  for (const t of targets) {
    const y = g + t;
    const fixed = `${c.x},${c.z},${y.toFixed(1)},${c.yaw},${c.pitch},${c.tHours}`;
    const fm = march({ ...c, y }, maxM);
    console.log(
      `  +${t} m clearance -> ${fixed}\n` +
        `     uAir ${smoothstep(AIR.nearM, AIR.farM, t).toFixed(3)}, view ray ${
          Number.isFinite(fm.firstHit) ? `under ground at ${fm.firstHit} m` : 'clear'
        }, worst ${fm.minClr.toFixed(1)} m at ${fm.minAt} m`
    );
  }
}
