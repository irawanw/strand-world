/* scan_water.mjs - pose scout for the sea surface.
 * Finds two seed-7 poses:
 *  1. `sea_level`: the middle of a real basin - the camera sits ~4 m above the
 *     water, looking level, so the frame shows (a) water to the horizon,
 *     (b) a shoreline and distant ridges, (c) enough depth (2-8 m) for the
 *     underwater tint gradient to read. Rejected: puddles (a basin must cover
 *     a 500 m disc), and a view that runs out of water within 800 m.
 *  2. `walk_path` (re-aim): the old start walks through a sub-sea basin, which
 *     since it means walking under a transparent water plane - the pose must
 *     stay DRY: ground above 0.6 m for the whole scripted walk (~120 m ahead)
 *     and within 60 m around it, with a gentle relief so the frame is not a wall.
 * Run: node tools/scan_water.mjs [seed]   (throwaway; picks land in App.ts
 * POSES + tools/poses.json). */
import { loadField } from './demField.mjs';

const SEED = Number(process.argv[2] ?? 7);
const STEP = 200; // coarse search lattice, metres
const HALF = 8192 - 1200; // stay 1.2 km inside the world edge

// the SHIPPED field (seed + public/dem): after the DEM a bare HeightV1 disagrees
// with the mesh by tens of metres inside the window and picks dry land under sea.
const { field: H } = await loadField(SEED);

const h = (x, z) => H.heightAt(x, z);
/** App pose convention: yaw 0 faces -Z. */
const fwd = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];

/** Fraction of a disc lattice (r, step) with H < 0. */
function wetFraction(x, z, r, step) {
  let n = 0, wet = 0;
  for (let dx = -r; dx <= r; dx += step) {
    for (let dz = -r; dz <= r; dz += step) {
      if (dx * dx + dz * dz > r * r) continue;
      n++;
      if (h(x + dx, z + dz) < 0) wet++;
    }
  }
  return wet / n;
}

/** Distance until the ground reaches 0 along a ray, plus the first ridge beyond. */
function waterRun(x, z, yaw) {
  const [fx, fz] = fwd(yaw);
  let run = 0;
  for (let d = 20; d <= 4000; d += 20) {
    if (h(x + fx * d, z + fz * d) >= 0) break;
    run = d;
  }
  let ridgeM = null;
  for (let d = run + 40; d <= 6000; d += 40) {
    if (h(x + fx * d, z + fz * d) > 20) { ridgeM = d; break; }
  }
  return { run, ridgeM };
}

// --- 1. sea pose -----------------------------------------------------------
const seaCandidates = [];
for (let x = -HALF; x <= HALF; x += STEP) {
  for (let z = -HALF; z <= HALF; z += STEP) {
    const g = h(x, z);
    if (g > -1.5 || g < -10) continue; // 1.5-10 m deep at the eye
    if (wetFraction(x, z, 500, 50) < 0.8) continue; // not a puddle
    let best = null;
    for (let i = 0; i < 8; i++) {
      const yaw = (i * Math.PI) / 4;
      const { run, ridgeM } = waterRun(x, z, yaw);
      if (run < 800 || ridgeM === null) continue;
      if (!best || ridgeM < best.ridgeM) best = { yaw, run, ridgeM };
    }
    if (best) seaCandidates.push({ x, z, g, ...best });
  }
}
seaCandidates.sort((a, b) => b.run - a.run || a.ridgeM - b.ridgeM);

// --- 2. dry walk corridor --------------------------------------------------
const walkCandidates = [];
for (let x = -HALF; x <= HALF; x += STEP) {
  for (let z = -HALF; z <= HALF; z += STEP) {
    const g = h(x, z);
    if (g < 1 || g > 8) continue; // dry, low, so the horizon stays interesting
    let ringDry = true;
    for (let a = 0; a < 8 && ringDry; a++) {
      const yaw = (a * Math.PI) / 4;
      const [fx, fz] = fwd(yaw);
      for (let d = 20; d <= 60; d += 20) if (h(x + fx * d, z + fz * d) < 0.4) { ringDry = false; break; }
    }
    if (!ringDry) continue;
    let best = null;
    for (let i = 0; i < 16; i++) {
      const yaw = (i * Math.PI) / 8;
      const [fx, fz] = fwd(yaw);
      let min = Infinity, max = -Infinity, steep = false;
      for (let d = 0; d <= 120; d += 10) {
        const px = x + fx * d, pz = z + fz * d;
        const v = h(px, pz);
        if (v < 0.6) { steep = true; break; }
        min = Math.min(min, v); max = Math.max(max, v);
        const e = 5;
        const dx = (h(px + e, pz) - h(px - e, pz)) / (2 * e);
        const dz = (h(px, pz + e) - h(px, pz - e)) / (2 * e);
        if (Math.atan(Math.hypot(dx, dz)) * 180 / Math.PI > 22) { steep = true; break; }
      }
      if (steep || max - min > 7) continue;
      if (!best || max - min < best.relief) best = { yaw, relief: +(max - min).toFixed(2) };
    }
    if (best) walkCandidates.push({ x, z, g: +g.toFixed(2), ...best });
  }
}
walkCandidates.sort((a, b) => a.relief - b.relief);

const show = (c) =>
  `  (${c.x}, ${c.z}) ground ${typeof c.g === 'number' ? c.g.toFixed(2) : c.g} m  yaw ${c.yaw.toFixed(2)}  ` +
  (c.run !== undefined ? `water run ${c.run} m, ridge at ${c.ridgeM} m` : `relief ${c.relief} m`);
console.log(`seed ${SEED}: ${seaCandidates.length} sea candidates`);
seaCandidates.slice(0, 6).forEach((c) => console.log(show(c)));
console.log(`seed ${SEED}: ${walkCandidates.length} dry walk candidates`);
walkCandidates.slice(0, 6).forEach((c) => console.log(show(c)));
