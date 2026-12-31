/** calibration: the moss patch field must cover
 * 15-20 % of the VISIBLE GROUND at the veg_moss CAMERA (forest edge - the
 * moss home), at most 5 % at walk_path and at most 8 % at veg_walk (both
 * OPEN meadow - "veg_walk 27.9 % is open meadow, <= 8 %").
 *
 * the census samples the VIEW CONE, not a box - a ±20 m box
 * around the camera point measures ground the camera never shows (the veg_moss
 * camera sits 20 m above a slope it looks DOWN at; half the box was behind and
 * under it). Each ray leaves the pose camera inside the real 60 deg x 16:9
 * frustum, marches the height field, and the hit point is the ground pixel.
 * Scores with the real mossBias + mossPatch twins of the ground.glsl /
 * hash.glsl shader pair. */
import { soilAt } from '../groundSoil';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { createHeightField } from '../height/createField';
import type { HeightV1 } from '../height/height';
import { decodeDem } from '../dem/demMap';
import { MaterialFields } from '../materials/fields';
import { queryAt, splatWeights } from '../materials/splat';
import { plantWeights, vegetationView } from '../materials/placementSplat';
import { MATERIALS_V1 } from '../../config/materials';

import { buildPatch, censusAt, mossBias, mossPatch, mossPatchCoarse } from './grass';
import { GRASS_V1 } from '../../config/grass';
import { WATER_V1 } from '../../config/water';

interface PoseCam {
  x: number;
  z: number;
  /** eye height, metres above sea; -1 = ground + 1.7 m (the shipped default) */
  y: number;
  yaw: number;
  pitch: number;
}

const FOV_Y = (60 * Math.PI) / 180; // App.ts PerspectiveCamera
const ASPECT = 1920 / 1080;

/** Cover = share of grass-dominated ground HITS inside the frustum whose
 * shipped moss mask > 0.5. Deterministic LCG, same sequence per run. */
const viewCoverAt = (
  height: HeightV1,
  fields: MaterialFields,
  cam: PoseCam
): { cover: number; hits: number; grassHits: number } => {
  let s = 20261103;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  // three.js looks down -Z; yaw is a Y rotation (YXZ), pitch about X.
  const fx = -Math.sin(cam.yaw) * Math.cos(cam.pitch);
  const fy = Math.sin(cam.pitch);
  const fz = -Math.cos(cam.yaw) * Math.cos(cam.pitch);
  const rx = Math.cos(cam.yaw);
  const rz = -Math.sin(cam.yaw); // right = forward x up, ground plane
  const kx = Math.tan(FOV_Y / 2) * ASPECT;
  const ky = Math.tan(FOV_Y / 2);
  const eyeY = cam.y > 0 ? cam.y : height.heightAt(cam.x, cam.z) + 1.7;
  let hits = 0;
  let grassHits = 0;
  let cover = 0;
  for (let i = 0; i < 12000; i++) {
    const u = (rnd() - 0.5) * 2 * 0.9; // keep off the very edge (crop: 2)
    const v = (rnd() - 0.5) * 2 * 0.9;
    // dir = f + right·u·kx + up·v·ky, up = cross(right, f) = (-rz·sin p, cos p, rx·sin p)
    let dx = fx + rx * u * kx - rz * Math.sin(cam.pitch) * v * ky;
    let dy = fy + Math.cos(cam.pitch) * v * ky;
    let dz = fz - rz * u * kx + rx * Math.sin(cam.pitch) * v * ky;
    const n = Math.hypot(dx, dy, dz);
    dx /= n;
    dy /= n;
    dz /= n;
    // march to the terrain: 1.2 m steps to 150 m; first crossing wins.
    let t = 0;
    let hit = false;
    let px = 0;
    let pz = 0;
    for (; t < 150; t += 1.2) {
      px = cam.x + dx * t;
      pz = cam.z + dz * t;
      const py = eyeY + dy * t;
      if (py <= height.heightAt(px, pz)) {
        hit = true;
        break;
      }
    }
    if (!hit || t < 3) continue; // sky / too-near misses carry no ground
    hits++;
    // moss reads the plant splat (grassPatch.patchCorner, plantWeights)
    const q0 = queryAt(height, fields, px, pz);
    const q = vegetationView(q0);
    const w = plantWeights(q0);
    let forestW = 0;
    let rockW = 0;
    let grassW = 0;
    let sandW = 0;
    for (const e of w) {
      const id = MATERIALS_V1[e.layer]!.id;
      if (id === 'forest_floor') forestW += e.weight;
      else if (id === 'rock' || id === 'cliff_rock' || id === 'gravel') rockW += e.weight;
      else if (id === 'grass_ground') grassW += e.weight;
      else if (id === 'sand') sandW += e.weight;
    }
    // the metric is TOTAL visible ground - the shader paints the moss
    // over any winning layer (forest_floor and rock carry most of veg_moss's
    // moss); only sand is excluded, exactly as the mask's (1 - sandW) does.
    if (grassW >= forestW && grassW >= rockW) grassHits++;
    const mask = Math.min(
      1,
      mossPatch(px, pz, mossBias(q, rockW, grassW, forestW), q.slopeDeg, 1) *
        (1 - sandW)
    );
    if (mask > 0.5) cover++;
  }
  return { cover: (100 * cover) / Math.max(1, hits), hits, grassHits };
};

describe('moss patch cover calibration', () => {
  const bin = readFileSync(path.join(process.cwd(), 'assets/dem/isafjordur.bin'));
  const dem = decodeDem(bin);
  const height = createHeightField(7, dem);
  const fields = new MaterialFields(7, height);

  it('covers 15-20 % of the visible ground at the veg_moss camera', () => {
    const r = viewCoverAt(height, fields, {
      x: -2327,
      z: 5205,
      y: 557.35,
      yaw: 3.14,
      pitch: -0.22,
    });
    console.log(`veg_moss view cover ${r.cover.toFixed(1)} % of ${r.hits} ground hits (${r.grassHits} grass-mat)`);
    expect(r.hits).toBeGreaterThan(2000);
    expect(r.cover).toBeGreaterThanOrEqual(15);
    expect(r.cover).toBeLessThanOrEqual(20);
  });

  it('covers at most 5 % of the visible ground at the walk_path camera', () => {
    const r = viewCoverAt(height, fields, {
      x: -4300,
      z: -5650,
      y: -1,
      yaw: 0.79,
      pitch: 0.06,
    });
    console.log(`walk_path view cover ${r.cover.toFixed(1)} % of ${r.hits} ground hits (${r.grassHits} grass-mat)`);
    expect(r.hits).toBeGreaterThan(1000);
    // rule C: open dry meadow <= 5 %, wet hollows only -
    // the grass_ground -0.30 bias penalty must pull walk_path under it.
    expect(r.cover).toBeLessThanOrEqual(5);
  });

  it('covers at most 8 % of the visible ground at the veg_walk camera', () => {
    const r = viewCoverAt(height, fields, {
      x: -2000,
      z: 5250,
      y: 769.7,
      yaw: 3.14,
      pitch: -0.26,
    });
    console.log(`veg_walk view cover ${r.cover.toFixed(1)} % of ${r.hits} ground hits (${r.grassHits} grass-mat)`);
    expect(r.hits).toBeGreaterThan(2000);
    // C: veg_walk reads as OPEN meadow - 27.9 % was
    // the gate failure; moss there must thin to <= 8 %.
    expect(r.cover).toBeLessThanOrEqual(8);
  });

  it('closes the walk_ground soil (gate E: cover index >= 1.0)', () => {
    // gate E: the carpet must cover its own ground - 0.76 was
    // the fail, raised via carpet WIDTH (grass.ts carpetWidth), not slots.
    const pm = GRASS_V1.patchM;
    // the nearest full turf: open soil (world/groundSoil) is bare on purpose
    let x = -4300, z = -5650;
    for (let k = 0; soilAt(x, z, fields.moistureAt(x, z)) > 0 && k < 400; k++) {
      x = -4300 + 1.5 * k * Math.cos(k * 2.4);
      z = -5650 + 1.5 * k * Math.sin(k * 2.4);
    }
    const p = buildPatch(
      { height, fields, seaLevelM: WATER_V1.seaLevelM },
      Math.floor(x / pm),
      Math.floor(z / pm),
      new Float32Array(64 * 3),
      GRASS_V1
    );
    const c = censusAt(p, x, z, GRASS_V1, GRASS_V1.grass, GRASS_V1.grass.bladesNear, {
      density: 0,
      bladesPerM2: 0,
      meanHeightM: 0,
      coverIndex: 0
    });
    console.log(`walk_ground cover index ${c.coverIndex.toFixed(2)} (${c.bladesPerM2.toFixed(0)} blades/m2)`);
    expect(c.coverIndex).toBeGreaterThanOrEqual(1.0);
  });

  it('thins continuously across the moss edge (RULE 11-03: no pop)', () => {
    // Per-element proof for the B ecotone + D stub: walk 6 spokes of
    // 24 m through the veg_moss site at 10 cm steps and score the two
    // weights - the CPU carpet thin (buildPatch: 1 - 0.75 ss(0.15,0.95,
    // COARSE mask)) may never drop more than HALF its carpet in one 10 cm
    // step (no one-step gap: the ecotone always dissolves, RULE 11-03);
    // the GPU stub weight (grass.vert: ss(0.1,0.75,COARSE mask), the
    // B twin) may never jump the full 0->1 (a ramp, never a binary decal).
    const ss = (a: number, b: number, x: number) => {
      const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    let worstThin = 0;
    let worstStub = 0;
    for (let a = 0; a < 6; a++) {
      let prevThin = -1;
      let prevStub = -1;
      for (let i = 0; i <= 240; i++) {
        const x = -2327 + Math.cos(a * 1.0472) * i * 0.1;
        const z = 5205 + Math.sin(a * 1.0472) * i * 0.1;
        const q = queryAt(height, fields, x, z);
        const w = splatWeights(q);
        let forestW = 0;
        let rockW = 0;
        let grassW = 0;
        for (const e of w) {
          const id = MATERIALS_V1[e.layer]!.id;
          if (id === 'forest_floor') forestW += e.weight;
          else if (id === 'rock' || id === 'cliff_rock' || id === 'gravel') rockW += e.weight;
          else if (id === 'grass_ground') grassW += e.weight;
        }
        const bias = mossBias(q, rockW, grassW, forestW);
        const thinMask = Math.min(1, mossPatch(x, z, bias, q.slopeDeg, 1, 0.55, 0.88));
        const thin = 1 - 0.75 * ss(0.15, 0.95, thinMask);
        const stub = ss(0.1, 0.75, Math.min(1, mossPatchCoarse(x, z, bias, q.slopeDeg, 1)));
        if (prevThin >= 0) {
          worstThin = Math.max(worstThin, Math.abs(thin - prevThin));
          worstStub = Math.max(worstStub, Math.abs(stub - prevStub));
        }
        prevThin = thin;
        prevStub = stub;
      }
    }
    console.log(`edge continuity: max thin step ${worstThin.toFixed(3)}, max stub step ${worstStub.toFixed(3)} per 10 cm`);
    expect(worstThin).toBeLessThan(0.55);
    expect(worstStub).toBeLessThan(0.999);
  });
});
