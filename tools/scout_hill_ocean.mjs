/* scout_hill_ocean.mjs - throwaway: find a hilltop that looks at the open sea,
 * for the `hill_ocean` pose. Scores every
 * 250 m grid point in a box around the known coast (sea_level pose at 6750,-6000):
 * eye height must be >= 120 m, and the ray toward the sea must fall monotonically to
 * below 0 m within 3 km (nothing blocking the horizon). Run: node tools/scout_hill_ocean.mjs [seed] */
import { loadField } from './demField.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { field } = await loadField(SEED);
const SEA = { x: 6750, z: -6000 };
const best = [];
for (let x = SEA.x - 4000; x <= SEA.x + 4000; x += 250) {
  for (let z = SEA.z - 4000; z <= SEA.z + 4000; z += 250) {
    const h = field.heightAt(x, z);
    if (h < 120 || h > 900) continue;
    // sample 8 directions; keep those where the ground falls to the sea quickly
    for (let d = 0; d < 8; d++) {
      const yaw = (d * Math.PI) / 4;
      const dx = Math.sin(yaw), dz = -Math.cos(yaw);
      let blocked = 0, distToSea = 0;
      for (let s = 1; s <= 24; s++) {
        const t = s * 250;
        const hs = field.heightAt(x + dx * t, z + dz * t);
        if (hs <= 0) { distToSea = t; break; }
        // does the ground stay below the sight line from the eye?
        if (hs > h - 0.06 * t) blocked++;
      }
      if (distToSea > 0 && distToSea <= 3000 && blocked === 0) best.push({ x, z, h: +h.toFixed(0), yaw: +yaw.toFixed(3), distToSea });
    }
  }
}
best.sort((a, b) => b.h - a.h);
console.log(JSON.stringify(best.slice(0, 12), null, 1));
