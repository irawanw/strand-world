/* scout_shore.mjs - PO1 pose scout: find a SHORELINE pose for the FFT sea.
 * Purpose: the PO1 gate needs a frame where the sea meets the land close to the
 * camera, because the two things a wave sim breaks first are (a) the water line
 * swimming as the camera moves and (b) the far shore aliasing. The old sea
 * only needed open water, so this scout is new.
 * Criteria (all measured on the SHIPPED field, tools/demField.mjs): dry sand
 * 0.5-4 m at the eye, a gentle slope (the water line must read flat), the first
 * water 10-60 m ahead, the ground still dry 25 m BEHIND (so the bottom of the
 * frame is beach and not water under the eye), 35-85 % of the 120 m forward fan
 * wet (a wall of sea or a puddle both fail), and no cliff over 12 m in the first
 * 60 m. Output includes `y` = ground + 1.7 m, ready to paste into App.ts POSES.
 * Run: node tools/scout_shore.mjs [seed] */
import { loadField, forward } from './demField.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { field, dem } = await loadField(SEED);
const h = (x, z) => field.heightAt(x, z);
console.log(`window ${dem.header.window ?? ''} halfM ${dem.halfM} cellM ${dem.header.cellM.toFixed(2)}`);

const slopeAt = (x, z) => Math.hypot(h(x + 1, z) - h(x - 1, z), h(x, z + 1) - h(x, z - 1)) / 2;

function firstWater(x, z, yaw, max = 60) {
  const [fx, fz] = forward(yaw);
  for (let d = 2; d <= max; d += 2) if (h(x + fx * d, z + fz * d) < 0) return d;
  return -1;
}

/** Wet fraction of the trapezoid ahead: 10..120 m out, +-60 m across. */
function wetFan(x, z, yaw) {
  const [fx, fz] = forward(yaw);
  const [rx, rz] = [fz, -fx];
  let n = 0;
  let wet = 0;
  for (let d = 10; d <= 120; d += 10) {
    for (let l = -60; l <= 60; l += 15) {
      n++;
      if (h(x + fx * d + rx * l, z + fz * d + rz * l) < 0) wet++;
    }
  }
  return wet / n;
}

const hits = [];
const EDGE = dem.halfM - 400; // stay inside the window and the world border
for (let x = -EDGE; x <= EDGE; x += 150) {
  for (let z = -EDGE; z <= EDGE; z += 150) {
    const g = h(x, z);
    if (g < 0.5 || g > 4) continue;
    if (slopeAt(x, z) > 0.3) continue;
    for (let yaw = 0; yaw < Math.PI * 2; yaw += Math.PI / 8) {
      const d = firstWater(x, z, yaw);
      if (d < 10) continue; // -1 (no water within 60 m) fails here too
      const [fx, fz] = forward(yaw);
      if (h(x - fx * 25, z - fz * 25) < 0.5) continue; // dry behind the eye
      const wet = wetFan(x, z, yaw);
      if (wet < 0.35 || wet > 0.85) continue;
      let cliff = false;
      for (let t = 10; t <= 60; t += 10) {
        for (const l of [-30, 0, 30]) {
          if (h(x + fx * t + fz * l, z + fz * t - fx * l) > 12) cliff = true;
        }
      }
      if (cliff) continue;
      hits.push({
        x,
        z,
        y: +(g + 1.7).toFixed(2),
        yaw: +yaw.toFixed(3),
        ground: +g.toFixed(2),
        waterAtM: d,
        wet: +wet.toFixed(2),
        slope: +slopeAt(x, z).toFixed(2)
      });
    }
  }
}
// prefer a long dry run behind (a real beach), then a mid-distance water line
hits.sort((a, b) => b.wet - a.wet === 0 ? a.waterAtM - b.waterAtM : Math.abs(b.waterAtM - 35) - Math.abs(a.waterAtM - 35));
console.log(`candidates: ${hits.length}`);
for (const hit of hits.slice(0, 15)) console.log(JSON.stringify(hit));
