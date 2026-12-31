/* probe_swash.mjs - measure the shore the swash has to paint, and place the
 * `shore_wet` pose on it. Along the sea_shore view ray (yaw 1.178 from -2950,-700) it
 * prints the height profile through the waterline and answers the three numbers the
 * shader's gates are set against:
 *   waterline   - metres from the eye to the first sample at or below the sea line
 *   wetWidthM   - how far inland the damp strip reaches, i.e. the run of the highest
 *                 predicted crest (uShoreA.x + the surge the shore field allows), and
 *   foamWidthM  - the same for the foam cap (uShoreC.y).
 * Both are what the agreed "wet band behind the foam line" has to be visible in, so
 * if wetWidthM is a few metres the pose must stand that close to the water.
 * Run: node tools/probe_swash.mjs [seed]
 */
import { loadHeightField } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { WV, height: field } = await loadHeightField({
  seed: SEED,
  extra: { WV: '/src/config/water.ts' }
});

const sea = WV.WATER_V1.seaLevelM;
const shore = WV.WATER_V1.shore;
const wave = WV.WATER_V1.shoreWave;

// forward = (-sin yaw, -cos yaw), the camera convention of app/App.ts poses.
const yaw = 1.178;
const fx = -Math.sin(yaw);
const fz = -Math.cos(yaw);
const ox = -2950;
const oz = -700;
const step = 0.5;
const maxD = 220;

const h = (d) => field.heightAt(ox + fx * d, oz + fz * d);
let waterline = -1;
let deepest = 0;
const rows = [];
for (let d = 0; d <= maxD; d += step) {
  const y = h(d);
  if (waterline < 0 && y <= sea) waterline = d;
  deepest = Math.min(deepest, y - sea);
  if (d < 90 && (d * 2) % 4 === 0)
    rows.push(`  d=${d.toFixed(0).padStart(3)} m  h-sea=${(y - sea).toFixed(2).padStart(6)} m`);
}
// The run-up the shader can paint (lib/shore.glsl `swash`: R = 0.55 * amplitude, at
// full exposure and grouping) and the height the foam cap is allowed above (the same R,
// cut off by shore.foamMaxM). Both are ceilings: the wet band reaches R, the white line
// sits at the instantaneous film edge, i.e. seaward of it.
const crestM = 0.55 * wave.amplitudeM;
const foamM = Math.min(crestM, shore.foamMaxM);
// Walk inland from the waterline while the ground stays under each ceiling: the band is
// contiguous from the water out, and its width is what the eye sees.
let wetEnd = waterline;
for (let d = waterline; d >= 0 && h(d) - sea <= crestM; d -= step) wetEnd = d;
let foamEnd = waterline;
for (let d = waterline; d >= 0 && h(d) - sea <= foamM; d -= step) foamEnd = d;
console.log(`seed ${SEED}, sea ${sea} m, along yaw ${yaw} from (${ox}, ${oz})`);
console.log(rows.join('\n'));
console.log(
  `waterline ${waterline.toFixed(1)} m ahead, deepest ${deepest.toFixed(2)} m within ${maxD} m`
);
console.log(
  `predicted crest ${crestM.toFixed(2)} m over sea -> damp to ${wetEnd.toFixed(1)} m ` +
    `(width ${(waterline - wetEnd).toFixed(1)} m); foam to ${foamEnd.toFixed(1)} m ` +
    `(width ${(waterline - foamEnd).toFixed(1)} m)`
);
const eyeBack = 14;
const ex = ox + fx * (waterline - eyeBack);
const ez = oz + fz * (waterline - eyeBack);
console.log(
  `shore_wet candidate: x ${ex.toFixed(1)} z ${ez.toFixed(1)} ground ${(h(waterline - eyeBack) - sea).toFixed(2)} m over sea`
);

// The local shoreline and the `breakers` pose. For every column in a 400 m box, the row
// where the ground crosses the sea line; a principal-axis fit on those points is the
// coast's tangent, which is the only direction that puts several sets across one frame.
// The camera then sits 30 m offshore along the onshore normal, eye 2.6 m over the water.
const pts = [];
for (let x = ox - 200; x <= ox + 200; x += 5) {
  let prev = field.heightAt(x, oz - 200) - sea;
  for (let z = oz - 200; z <= oz + 200; z += 5) {
    const y = field.heightAt(x, z) - sea;
    if (prev <= 0 !== y <= 0) pts.push([x, z - 5 * (prev / (y - prev))]);
    prev = y;
  }
}
const n = pts.length || 1;
const mx = pts.reduce((s, p) => s + p[0], 0) / n;
const mz = pts.reduce((s, p) => s + p[1], 0) / n;
let sxx = 0;
let sxz = 0;
let szz = 0;
for (const [x, z] of pts) {
  const dx = x - mx;
  const dz = z - mz;
  sxx += dx * dx;
  sxz += dx * dz;
  szz += dz * dz;
}
const th = 0.5 * Math.atan2(2 * sxz, sxx - szz);
let tx = Math.cos(th);
let tz = Math.sin(th);
// The onshore normal, and a tangent that runs with the land on the camera's left so the
// beach (not the open fjord) fills the far half of the frame.
// The anchor is the WATERLINE point, not the sea_shore eye (which sits 50 m inland, so
// every "is this wet or dry" test below would answer for the wrong ground).
const wx = ox + fx * waterline;
const wz = oz + fz * waterline;
let nx = tz;
let nz = -tx;
const wl = (d) => field.heightAt(wx + nx * d, wz + nz * d);
if (wl(20) < sea) {
  nx = -nx;
  nz = -nz;
}
if (field.heightAt(wx + tx * 60 + nx * 25, wz + tz * 60 + nz * 25) < sea) {
  tx = -tx;
  tz = -tz;
}
const bYaw = Math.atan2(-tx, -tz);
// The breakers pose: 35 m BEYOND the waterline along the sea_shore ray (the profile puts
// the bed ~1.7 m down there, which is where a 0.55 m swell meets the 0.42 * depth
// breaking limit), looking ALONG the coast - the one direction that lays several sets
// across a single frame. `lookYaw` picks the tangent that faces up-coast.
const bx = wx + fx * 35; // the ray points INLAND, so seaward of the waterline is +f
const bz = wz + fz * 35;
const lookYaw = bYaw > 0 ? bYaw : bYaw + Math.PI;
console.log(
  `shoreline fit on ${pts.length} crossings, tangent (${tx.toFixed(2)}, ${tz.toFixed(2)}), ` +
    `onshore (${nx.toFixed(2)}, ${nz.toFixed(2)}), ground 20 m onshore ${(wl(20) - sea).toFixed(2)} m`
);
console.log(
  `breakers candidate: x ${bx.toFixed(1)} z ${bz.toFixed(1)} y ${(sea + 2.6).toFixed(2)} ` +
    `yaw ${lookYaw.toFixed(3)} pitch -0.05, depth ${(sea - field.heightAt(bx, bz)).toFixed(2)} m`
);
for (const d of [10, 25, 40, 60]) {
  console.log(
    `  ${String(d).padStart(3)} m along the tangent: water depth ${(sea - field.heightAt(bx + tx * d, bz + tz * d)).toFixed(2)} m, ` +
      `onshore 20 m: ${(field.heightAt(bx + tx * d + nx * 20, bz + tz * d + nz * 20) - sea).toFixed(2)} m`
  );
}
