/* scan_fly.mjs - pose scout for the P2.0a regression pose `fly_level`.
 * Finds a point to FLY 60 m above a high flank (H > 600 m) where looking
 * level (pitch 0) shows descending ground in front: exactly the view that used
 * to lose its terrain to the sea-level cull sphere. Extra filter: nothing
 * within CLEAR_M may rise above the eye, so no near ridge fills the frame (a
 * neighbouring wall both hides the band under test and turns its own LOD skirt
 * into a visible cliff, which is a separate defect).
 * Run: node tools/scan_fly.mjs [seed]   (throwaway; the pick lands in App.ts
 * POSES + tools/poses.json). */
import { loadModules, forward, slopeDegAt } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);
const AGL = 60; // metres above the flank, per the agreed pose spec
const CLEAR_M = 200; // nothing above the eye within this radius, view sector

const { m } = await loadModules({ m: '/src/world/height/height.ts' });
const H = new m.HeightV1(SEED);

// App pose convention: yaw 0 faces -Z
const fwd = forward;
const slopeDeg = (x, z) => slopeDegAt(H, x, z);
/** Highest ground within r metres of (x,z) inside the view sector (yaw +/-half,
 * 25 m lattice): the frame's ground band must not be occluded by a neighbour. */
const maxSector = (x, z, yaw, r, half) => {
  let hi = -Infinity;
  const [fx, fz] = fwd(yaw);
  for (let dx = -r; dx <= r; dx += 25) {
    for (let dz = -r; dz <= r; dz += 25) {
      const d = Math.hypot(dx, dz);
      if (d > r || d === 0) continue;
      if ((dx * fx + dz * fz) / d < Math.cos(half)) continue;
      hi = Math.max(hi, H.heightAt(x + dx, z + dz));
    }
  }
  return hi;
};

const best = [];
for (let x = -7000; x <= 7000; x += 250) {
  for (let z = -7000; z <= 7000; z += 250) {
    const h0 = H.heightAt(x, z);
    if (h0 < 600 || slopeDeg(x, z) > 40) continue;
    for (let k = 0; k < 16; k++) {
      const yaw = (k * Math.PI) / 8;
      const [fx, fz] = fwd(yaw);
      // near ground must sit below the eye (that is the band the cull bug ate)
      const near = H.heightAt(x + fx * 120, z + fz * 120);
      const mid = H.heightAt(x + fx * 600, z + fz * 600);
      if (h0 - near < 40 || h0 - mid < 80) continue;
      // nothing may poke above the eye nearby: a near ridge would fill the
      // frame (and draw its own LOD skirt as a cliff) instead of showing the
      // descending ground under test
      if (maxSector(x, z, yaw, CLEAR_M, 0.9) > h0 + AGL) continue;
      // relief stacked ahead so the frame is not an empty valley
      let minH = Infinity;
      let maxH = -Infinity;
      // relief must stack up outside the clearance ring, or the two filters
      // contradict each other and nothing qualifies
      for (let d = 800; d <= 4000; d += 100) {
        const hh = H.heightAt(x + fx * d, z + fz * d);
        minH = Math.min(minH, hh);
        maxH = Math.max(maxH, hh);
      }
      const relief = maxH - minH;
      if (relief < 250) continue;
      best.push({
        x,
        z,
        y: +(h0 + AGL).toFixed(1),
        ground: +h0.toFixed(1),
        yaw: +yaw.toFixed(2),
        drop120: +(h0 - near).toFixed(0),
        drop600: +(h0 - mid).toFixed(0),
        relief: +relief.toFixed(0),
        maxAhead: +maxH.toFixed(0)
      });
    }
  }
}

best.sort((a, b) => b.relief - a.relief || b.drop600 - a.drop600);
console.log(`seed ${SEED}: ${best.length} candidates`);
for (const c of best.slice(0, 12)) console.log(JSON.stringify(c));

const pick = best[0];
if (pick) {
  console.log(`\nmap around (${pick.x},${pick.z}), eye y=${pick.y}  ('#' above eye, '+' within 120 m below, '.' within 300 m):`);
  for (let j = -12; j <= 12; j++) {
    let row = '';
    for (let i = -12; i <= 12; i++) {
      const h = H.heightAt(pick.x + i * 100, pick.z + j * 100);
      row += h > pick.y ? '#' : h > pick.y - 120 ? '+' : h > pick.y - 300 ? '.' : ' ';
    }
    console.log(`z${String(pick.z + j * 100).padStart(6)} |${row}|`);
  }
}
