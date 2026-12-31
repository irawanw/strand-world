/* scan_veg.mjs (PV-a) - pose scout for the ground-cover shots.
 *
 * The gate wants two cameras: `veg_walk` (eye 1.7 m, 15 deg down, rocks in the
 * near ground) and `veg_slope` (looking up a 25-35 deg slope with scree). Both
 * must sit where the PV-a RULES actually place rocks, so this runs the real
 * field (seed 7 + public/dem/isafjordur.bin, the same window the mesh bakes) and
 * the real `RockScatter` - a pose with no rocks in it is not a test.
 *
 * Pass A (cheap): a lattice of candidate eyes; reject wet ground and steep feet,
 * then walk a ray in 8 directions and keep the ones with rock country (slope >=
 * 30 deg) ahead. Pass B: for the survivors, generate the scatter cells around
 * the eye for real and count instances in front.
 *
 * Run: node tools/scan_veg.mjs [seed] [stepM]   (throwaway; picks land in
 * App.ts POSES + tools/poses.json). */
import fs from 'node:fs';
import { createServer } from 'vite';

const SEED = Number(process.argv[2] ?? 7);
const STEP = Number(process.argv[3] ?? 250);
const RANGE = 8000;

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const HM = await s.ssrLoadModule('/src/world/height/createField.ts');
const DM = await s.ssrLoadModule('/src/world/dem/demMap.ts');
const FM = await s.ssrLoadModule('/src/world/materials/fields.ts');
const SM = await s.ssrLoadModule('/src/world/scatter/scatter.ts');
const CV = await s.ssrLoadModule('/src/config/scatter.ts');
const WV = await s.ssrLoadModule('/src/config/water.ts');
await s.close();

const file = fs.readFileSync('public/dem/isafjordur.bin');
const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const map = DM.decodeDem(bytes);
const height = HM.createHeightField(SEED, map);
const probe = {
  height,
  fields: new FM.MaterialFields(SEED, height),
  seaLevelM: WV.WATER_V1.seaLevelM
};
const manifest = JSON.parse(fs.readFileSync('public/models/rocks/manifest.json', 'utf8'));
const heights = manifest.models.map((m) => m.heightM);
const scatter = new SM.RockScatter(SEED, manifest.models.length, heights, probe);
const cfg = CV.SCATTER_V1.rock;
const queryAt = (x, z) => SM.splatQueryOf(probe, x, z);

// App pose convention: yaw 0 faces -Z.
const fwd = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];
const scratch = new Float32Array(cfg.maxPerCell * SM.INSTANCE_STRIDE);

/** Instances the rules place within `r` of (x, z), and how many of them are in
 * front of the direction `yaw` (the ones a shot at this eye would see). */
function rocksNear(x, z, yaw, r) {
  const [fx, fz] = fwd(yaw);
  const cell = Math.ceil(r / cfg.cellM);
  const ix = Math.floor(x / cfg.cellM);
  const iz = Math.floor(z / cfg.cellM);
  let near = 0;
  let front = 0;
  let biggest = 0;
  for (let a = -cell; a <= cell; a++) {
    for (let b = -cell; b <= cell; b++) {
      const n = scatter.generateCell(ix + a, iz + b, scratch, 0);
      for (let o = 0; o < n * SM.INSTANCE_STRIDE; o += SM.INSTANCE_STRIDE) {
        const dx = scratch[o + SM.I_X] - x;
        const dz = scratch[o + SM.I_Z] - z;
        const d = Math.hypot(dx, dz);
        if (d > r) continue;
        near++;
        if (dx * fx + dz * fz > 0) front++;
        biggest = Math.max(biggest, scratch[o + SM.I_SCALE]);
      }
    }
  }
  return { near, front, biggest };
}

/** Walk the forward ray: the steepest slope within `toM`, where it is, and how
 * much ground it gains. */
function rayProfile(x, z, yaw, toM) {
  const [fx, fz] = fwd(yaw);
  const h0 = height.heightAt(x, z);
  let maxSlope = 0;
  let maxAt = 0;
  let h60 = h0;
  for (let d = 20; d <= toM; d += 20) {
    const px = x + fx * d;
    const pz = z + fz * d;
    const q = queryAt(px, pz);
    if (q.slopeDeg > maxSlope) {
      maxSlope = q.slopeDeg;
      maxAt = d;
    }
    if (d === 60) h60 = height.heightAt(px, pz);
  }
  return { maxSlope, maxAt, gain60: h60 - h0 };
}

const YAWS = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);

// `--at=x,z,yaw[,yaw...]` checks ONE camera instead of hunting: an App pose with no
// `y` is placed at sea level plus the eye height, NOT on the ground (only the
// `frames` poses walk the rig onto the surface), so a static pose must carry the
// ground height it was surveyed at. This prints that number.
const AT = (process.argv.find((a) => a.startsWith('--at=')) ?? '')
  .slice(5)
  .split(',')
  .map(Number)
  .filter(Number.isFinite);
if (AT.length >= 2) {
  const [x, z] = AT;
  const h = height.heightAt(x, z);
  console.log(
    `eye (${x}, ${z}): ground h=${h.toFixed(1)} m -> pose y=${(h + 1.7).toFixed(1)} ` +
      `(foot ${queryAt(x, z).slopeDeg.toFixed(1)} deg)`
  );
  for (const yaw of AT.length > 2 ? AT.slice(2) : YAWS) {
    const p = rayProfile(x, z, yaw, 200);
    const a = rocksNear(x, z, yaw, 45);
    const b = rocksNear(x, z, yaw, 80);
    console.log(
      `  yaw=${yaw.toFixed(2)} d=${scatter.densityAt(x, z).toFixed(3)} ` +
      `wall=${p.maxSlope.toFixed(0)}deg@${p.maxAt}m ` +
        `gain60=${p.gain60.toFixed(1)}m pitch=${Math.atan2(p.gain60, 60).toFixed(2)} ` +
        `rocks45=${a.front}/${a.near} rocks80=${b.front}/${b.near} ` +
        `maxscale=${b.biggest.toFixed(2)}`
    );
  }
  process.exit(0);
}

const coarse = [];
for (let x = -RANGE; x <= RANGE; x += STEP) {
  for (let z = -RANGE; z <= RANGE; z += STEP) {
    const h = height.heightAt(x, z);
    if (h < probe.seaLevelM + 4) continue;
    const foot = queryAt(x, z).slopeDeg;
    if (foot > 12) continue; // both shots start on ground you can stand on
    for (const yaw of YAWS) {
      const p = rayProfile(x, z, yaw, 200);
      if (p.maxSlope < 30) continue; // no rock country in frame
      coarse.push({ x, z, h, foot, yaw, ...p });
    }
  }
}
coarse.sort((a, b) => b.maxSlope - a.maxSlope);
console.log(`pass A: ${coarse.length} candidate eyes with a wall ahead`);

function report(kind, list) {
  console.log(`\n=== ${kind} ===`);
  for (const c of list.slice(0, 8)) {
    const pitch = Math.atan2(c.gain60, 60);
    console.log(
      `  (${c.x.toFixed(0)}, ${c.z.toFixed(0)}) h=${c.h.toFixed(0)} foot=${c.foot.toFixed(1)}deg ` +
        `yaw=${c.yaw.toFixed(2)} wall=${c.maxSlope.toFixed(0)}deg@${c.maxAt}m ` +
        `gain60=${c.gain60.toFixed(1)}m pitch=${pitch.toFixed(2)} ` +
        `d=${c.d.toFixed(3)} ` +
        `rocks ${c.rocks.front}/${c.rocks.near} in front of ${c.r}m maxscale=${c.rocks.biggest.toFixed(2)}`
    );
  }
}

const scored = (list, r, minFront) => {
  const out = [];
  for (const c of list.slice(0, 240)) {
    const rocks = rocksNear(c.x, c.z, c.yaw, r);
    if (rocks.front < minFront) continue;
    // `d` is the density the rules actually give this eye: it says whether a
    // sparse shot is a thin scree field or a mis-seated camera (the slope alone
    // does not, because the splat rules, not the angle, own the material).
    out.push({ ...c, rocks, r, d: scatter.densityAt(c.x, c.z) });
  }
  return out;
};

// veg_walk: rocks in the near ground, a wall behind them for context.
const walk = scored(coarse, 45, 10).sort(
  (a, b) => b.rocks.front + b.maxSlope / 8 - a.rocks.front - a.maxSlope / 8
);
report('veg_walk  (eye 1.7 m, 15 deg down)', walk);

// veg_slope: the foot of a sustained 25-35 deg slope with scree on it.
const slope = scored(
  coarse.filter((c) => c.maxSlope >= 25 && c.maxSlope <= 40 && c.gain60 > 6),
  80,
  4
).sort((a, b) => b.rocks.front - a.rocks.front);
report('veg_slope (looking up a 25-35 deg slope)', slope);
