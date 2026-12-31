/* probe_caustics_pose.mjs (one-shot) - find where to stand to see the seabed's
 * light net. The caustic field only shows on ground the sun reaches THROUGH water, so
 * the gate pose needs a shallow, gently sloping sand bed: depth 0.2-1.2 m within
 * ~20 m of the eye, with the eye above the sea line.
 * Prints the depth profile along the sea_shore ray and along the reverse (looking back
 * at the shore from just seaward of the waterline), then prints the candidate eye.
 * Run: node tools/probe_caustics_pose.mjs [seed]   (kept: src/app/App.ts cites these
 * numbers for the sea_bed eye, the way tools/probe_swash.mjs does)
 */
import { loadHeightField } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { WV, height: field } = await loadHeightField({
  seed: SEED,
  extra: { WV: '/src/config/water.ts' }
});

const sea = WV.WATER_V1.seaLevelM;

// forward = (-sin yaw, -cos yaw), the camera convention of app/App.ts poses.
const yaw = 1.178;
const fx = -Math.sin(yaw);
const fz = -Math.cos(yaw);
const ox = -2950;
const oz = -700;

const h = (x, z) => field.heightAt(x, z);
let waterline = -1;
for (let d = 0; d <= 220; d += 0.5) {
  if (h(ox + fx * d, oz + fz * d) <= sea) {
    waterline = d;
    break;
  }
}
console.log(`waterline at d=${waterline} m from the sea_shore eye`);
const wlX = ox + fx * waterline;
const wlZ = oz + fz * waterline;
console.log(`waterline x=${wlX.toFixed(1)} z=${wlZ.toFixed(1)}`);

// depth and bed slope going seaward from the waterline
for (let d = 0; d <= 40; d += 2) {
  const x = wlX + fx * d;
  const z = wlZ + fz * d;
  const depth = sea - h(x, z);
  const dx = h(x + 1, z) - h(x - 1, z);
  const dz = h(x, z + 1) - h(x, z - 1);
  const slope = Math.hypot(dx, dz) / 2;
  console.log(`seaward ${d} m: depth ${depth.toFixed(2)} m, bed slope ${slope.toFixed(3)}`);
}

// candidate eye: `standM` seaward of the waterline, looking back at the shore
for (const standM of [8, 12, 16, 20]) {
  const ex = wlX + fx * standM;
  const ez = wlZ + fz * standM;
  const back = yaw + Math.PI;
  const bx = -Math.sin(back);
  const bz = -Math.cos(back);
  const row = [];
  for (let d = 2; d <= 24; d += 2) {
    const x = ex + bx * d;
    const z = ez + bz * d;
    row.push(`${d}m:${(sea - h(x, z)).toFixed(2)}`);
  }
  console.log(`eye ${standM} m seaward x=${ex.toFixed(1)} z=${ez.toFixed(1)} yaw=${back.toFixed(3)} depth toward shore ${row.join(' ')}`);
}
