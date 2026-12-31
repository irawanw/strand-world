// THROWAWAY: measure the grass thinning factor over the
// veg_moss VIEW CONE, OLD coarse band (0.60/0.95, mossPatchCoarse) vs NEW
// fine band (0.55/0.88, mossPatch). Run: node tools/probe_thin.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const server = await createServer({ logLevel: 'error', server: { middlewareMode: true } });
const load = (m) => server.ssrLoadModule(m);
const { mossBias, mossPatch, mossPatchCoarse } = await load('/src/world/scatter/grass.ts');
const { createHeightField } = await load('/src/world/height/createField.ts');
const { decodeDem } = await load('/src/world/dem/demMap.ts');
const { MaterialFields } = await load('/src/world/materials/fields.ts');
const { queryAt, splatWeights } = await load('/src/world/materials/splat.ts');
const { MATERIALS_V1 } = await load('/src/config/materials.ts');

const dem = decodeDem(fs.readFileSync(path.join(process.cwd(), 'assets/dem/isafjordur.bin')));
const height = createHeightField(7, dem);
const fields = new MaterialFields(7, height);

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// veg_moss camera (App.ts): -2327, 557.35 (y), 5205, yaw 3.14, pitch -0.22.
const cam = { x: -2327, z: 5205, y: 557.35, yaw: 3.14, pitch: -0.22 };
const FOV_Y = (60 * Math.PI) / 180;
const ASPECT = 1920 / 1080;
let s = 20261103;
const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
const fx = -Math.sin(cam.yaw) * Math.cos(cam.pitch);
const fy = Math.sin(cam.pitch);
const fz = -Math.cos(cam.yaw) * Math.cos(cam.pitch);
const rx = Math.cos(cam.yaw);
const rz = -Math.sin(cam.yaw);
const kx = Math.tan(FOV_Y / 2) * ASPECT;
const ky = Math.tan(FOV_Y / 2);

let sumOld = 0;
let sumNew = 0;
let n = 0;
let killedNew = 0;
let killedOld = 0;
for (let i = 0; i < 4000; i++) {
  const u = (rnd() - 0.5) * 1.8;
  const v = (rnd() - 0.5) * 1.8;
  let dx = fx + rx * u * kx - rz * Math.sin(cam.pitch) * v * ky;
  let dy = fy + Math.cos(cam.pitch) * v * ky;
  let dz = fz - rz * u * kx + rx * Math.sin(cam.pitch) * v * ky;
  const nn = Math.hypot(dx, dy, dz);
  dx /= nn;
  dy /= nn;
  dz /= nn;
  let t = 0;
  let hit = false;
  let px = 0;
  let pz = 0;
  for (; t < 60; t += 1.2) {
    px = cam.x + dx * t;
    pz = cam.z + dz * t;
    if (cam.y + dy * t <= height.heightAt(px, pz)) {
      hit = true;
      break;
    }
  }
  if (!hit || t < 5) continue;
  const q = queryAt(height, fields, px, pz);
  const w = splatWeights(q);
  let rockW = 0;
  let grassW = 0;
  let forestW = 0;
  let sandW = 0;
  for (const e of w) {
    const id = MATERIALS_V1[e.layer].id;
    if (id === 'rock' || id === 'cliff_rock' || id === 'gravel') rockW += e.weight;
    else if (id === 'grass_ground') grassW += e.weight;
    else if (id === 'forest_floor') forestW += e.weight;
    else if (id === 'sand') sandW += e.weight;
  }
  const bias = mossBias(q, rockW, grassW, forestW);
  const oldM = mossPatchCoarse(px, pz, bias, q.slopeDeg, 1) * (1 - sandW);
  const newM = mossPatch(px, pz, bias, q.slopeDeg, 1, 0.55, 0.88) * (1 - sandW);
  const fOld = 1 - 0.75 * smoothstep(0.15, 0.95, oldM);
  const fNew = 1 - 0.75 * smoothstep(0.15, 0.95, newM);
  sumOld += fOld;
  sumNew += fNew;
  if (fNew < 0.5) killedNew++;
  if (fOld < 0.5) killedOld++;
  n++;
}
console.log(
  `hits ${ n }: mean density OLD ${ (sumOld / n).toFixed(3) } NEW ${ (sumNew / n).toFixed(3) }, ` +
    `cells<0.5 OLD ${ killedOld } NEW ${ killedNew }`
);
await server.close();
