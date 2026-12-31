/* scan_route.mjs - throwaway pose scout: find a straight scripted walk
 * route whose slope stays under a limit, with relief in view. Run with
 * `node tools/scan_route.mjs [maxSlopeDeg]`. Not part of any npm script; the
 * chosen route is committed in App.ts POSES + tools/poses.json. */
import { loadModules, forward, slopeDegAt } from './lib/ssrProbe.mjs';

const MAX_SLOPE = Number(process.argv[2] ?? 30);
const PATH_M = 94; // the scripted timeline: 2 m at 2 m/s, then 91 m at 9 m/s
const STEP_M = 0.5;

const { m } = await loadModules({ m: '/src/world/height/height.ts' });
const H = new m.HeightV1(7);

// App pose convention: yaw 0 faces -Z
const fwd = forward;
const slopeDeg = (x, z) => slopeDegAt(H, x, z);

const results = [];
for (let x = -6000; x <= 6000; x += 500) {
  for (let z = -6000; z <= 6000; z += 500) {
    for (let k = 0; k < 24; k++) {
      const yaw = (k * Math.PI) / 12;
      const [fx, fz] = fwd(yaw);
      let maxSlope = 0;
      let minH = Infinity;
      let maxH = -Infinity;
      let ok = true;
      for (let d = 0; d <= PATH_M; d += STEP_M) {
        const px = x + fx * d;
        const pz = z + fz * d;
        const h = H.heightAt(px, pz);
        if (h < 6) ok = false; // dry ground, > sea + 5 m; also out of the wade anim (P5)
        minH = Math.min(minH, h);
        maxH = Math.max(maxH, h);
        const sl = slopeDeg(px, pz);
        if (sl > maxSlope) maxSlope = sl;
        if (maxSlope > MAX_SLOPE) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      // scenery: relief 300 m to either side of the START, perpendicular to the
      // walk (what the shot actually frames)
      let lo = Infinity;
      let hi = -Infinity;
      for (let a = 0; a < 12; a++) {
        const ang = (a * Math.PI) / 6;
        const rx = x + Math.cos(ang) * 300 - fx * 250;
        const rz = z + Math.sin(ang) * 300 - fz * 250;
        const h = H.heightAt(rx, rz);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      // The FRAMED ground has to be dry as well: the sea is a camera-centred
      // plane, so one flooded basin inside the view fills the whole lower frame
      // (that is how walk_path_0..4 became pure water at seed 7).
      if (lo < 6) continue;
      results.push({ x, z, yaw, maxSlope: +maxSlope.toFixed(1), minH: +minH.toFixed(0), maxH: +maxH.toFixed(0), relief: +(hi - lo).toFixed(0) });
    }
  }
}

results.sort((a, b) => b.relief - a.relief);
console.log(`routes with max slope < ${MAX_SLOPE} deg: ${results.length}`);
for (const r of results.slice(0, 12)) {
  console.log(
    `(${r.x},${r.z}) yaw ${r.yaw.toFixed(2)} maxSlope ${r.maxSlope} ` +
      `H ${r.minH}..${r.maxH} relief ${r.relief}`
  );
}
