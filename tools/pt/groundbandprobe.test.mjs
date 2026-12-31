/* groundbandprobe.test.mjs - where the meadow band data comes from (PT.10e).
 * Purpose: sample the REAL habitat fields around a camera and print what the
 * ground-cover layers actually see, so their bands are set from measured
 * numbers instead of guessed ones. The PT.10d bands excluded the meadow the
 * user stands in; this probe is the evidence that a band change helps or not.
 * Inputs: seed 7 + public/dem/isafjordur.bin (the shipped survey), a centre
 * [x, z], a radius and the layers from config/habitat/compositions/groundCover.
 * Outputs: to stdout - percentiles of slope / moisture / curvature / altitude /
 * trail distance, and per layer the habitat-score percentiles plus the share of
 * samples the score passes (>=0.5 / >=0.2 / >0.05).
 * Invariants: pure CPU (no browser, no GPU); deterministic; the same
 * fieldRecordAt + habitatScore the pt worker's groundSites job calls.
 * How to change safely: nothing in src/ imports this - it is a measurement,
 * not a code path. Change the CENTRE/RING constants to probe another meadow. */
import { describe, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHeightField } from '../../src/world/height/createField';
import { MaterialFields } from '../../src/world/materials/fields';
import { decodeDem } from '../../src/world/dem/demMap';
import { fieldRecordAt } from '../../src/world/habitat/fieldRecord';
import { habitatScore } from '../../src/world/habitat/composition';
import { trailShapeOf } from '../../src/world/habitat/trail';
import { GROUND_SPECIES } from '../../src/config/habitat/compositions/groundCover';
import { MEADOW_SLOPE_V1 } from '../../src/config/habitat/compositions/meadowSlope';
import { groundSites } from '../../src/world/scatter/groundSites';
import { fbm } from '../../src/world/noise/hashNoise';
import { WATER_V1 } from '../../src/config/water';
import { FOREST_WALK_LAB } from '../../src/config/forestWalkLab';

const CENTRE = [-2638.2, -4731.5]; // the meadow review cam
const RING_M = 250;
const STEP_M = 10;

const pct = (a, p) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * p)))];

describe('ground band probe', () => {
  it('samples the real fields at the meadow ring', () => {
    const seed = 7;
    const dem = decodeDem(readFileSync('public/dem/isafjordur.bin'));
    const height = createHeightField(seed, dem);
    const fields = new MaterialFields(seed, height);
    const t = MEADOW_SLOPE_V1.trail;
    const polys = [{ path: t.path, ...(t.fadeInM !== undefined ? { fadeInM: t.fadeInM } : {}) },
      ...(t.chain ?? []).map((c) => ({ path: c.path, ...(c.fadeOutM !== undefined ? { fadeOutM: c.fadeOutM } : {}) }))];
    const trail = trailShapeOf(polys, { ...t }, seed);
    const frame = { sunFacingRad: MEADOW_SLOPE_V1.sunFacingRad };
    const [cx, cz] = CENTRE;
    const rows = [];
    for (let dz = -RING_M; dz <= RING_M; dz += STEP_M) for (let dx = -RING_M; dx <= RING_M; dx += STEP_M) {
      const d = Math.hypot(dx, dz);
      if (d > RING_M) continue;
      const x = cx + dx, z = cz + dz;
      const r = fieldRecordAt(height, fields, { trail, rock: null }, x, z);
      rows.push({ d, r });
    }
    const near = rows.filter((q) => q.d <= 60);
    const stat = (rowsIn, f) => {
      const a = rowsIn.map((q) => f(q.r)).sort((x, y) => x - y);
      return [0.05, 0.25, 0.5, 0.75, 0.95].map((q) => `p${q * 100} ${pct(a, q).toFixed(2)}`).join(' ');
    };
    const where = `${rows.length} samples within ${RING_M} m of ${cx},${cz} (${near.length} within 60 m)`;
    process.stdout.write(`[bands] ${where}\n`);
    for (const [name, f] of [['slope', (r) => r.slopeDeg], ['moisture', (r) => r.moisture],
      ['curvature', (r) => r.curvature], ['heightM', (r) => r.heightM], ['trailDist', (r) => Math.min(r.trailDistM, 999)]]) {
      process.stdout.write(`[bands] ${name.padEnd(9)} all: ${stat(rows, f)}\n`);
      process.stdout.write(`[bands] ${name.padEnd(9)} 60m: ${stat(near, f)}\n`);
    }
    for (const s of GROUND_SPECIES) {
      const sc = rows.map((q) => habitatScore(q.r, s.layer, frame)).sort((x, y) => x - y);
      const share = (th) => `${((sc.length - sc.findIndex((v) => v >= th)) / sc.length).toFixed(3)}`;
      const p = [0.5, 0.75, 0.95].map((q) => `p${q * 100} ${pct(sc, q).toFixed(2)}`).join(' ');
      process.stdout.write(`[bands] ${s.arm} ${s.name}: score ${p} | share>=0.5 ${share(0.5)}` +
        ` >=0.2 ${share(0.2)} >0.05 ${share(0.05)}\n`);
    }
    // PT.10g tuning aid: the fbm patch field percentiles per row patchScaleM
    for (const s of GROUND_SPECIES) {
      const a = [];
      for (let dz = -250; dz <= 250; dz += 5) for (let dx = -250; dx <= 250; dx += 5) {
        if (Math.hypot(dx, dz) > 250) continue;
        a.push(fbm((cx + dx) / s.patchScaleM, (cz + dz) / s.patchScaleM, seed));
      }
      a.sort((x, y) => x - y);
      const at = (q) => a[Math.floor(a.length * q)].toFixed(2);
      process.stdout.write(`[bands] patch ${s.arm} scale${s.patchScaleM}: p10 ${at(0.1)} p25 ${at(0.25)}` +
        ` p50 ${at(0.5)} p75 ${at(0.75)} p90 ${at(0.9)} (cut ${s.layer.patchCover})\n`);
    }
    // the acceptance table: the REAL site rule (worker opts) over a 768 m square
    const half = 384;
    for (const s of GROUND_SPECIES) {
      const recs = groundSites(height, fields, { trail, rock: null }, {
        seed, extent: [cx - half, cz - half, cx + half, cz + half], purpose: s.arm,
        spacingM: s.spacingM, jitter: s.jitter, patchScaleM: s.patchScaleM, layer: s.layer, frame,
        seaLevelM: WATER_V1.seaLevelM, shoreSetbackM: FOREST_WALK_LAB.trees.shoreSetbackM,
        keepMax: s.keepMax, trailCoreM: 1.5, rockCoreM: 4, latticeM: s.latticeM,
        eco: FOREST_WALK_LAB.trees.ecology, keepFloor: s.layer.stragglerRate,
        // PT.10g: mirror the worker (hard patch mask + clumps) when the row has them
        patchFloor: 0, patchCut: s.layer.patchCover,
        clumpPlants: s.layer.clumpPlants, clumpSigmaM: s.layer.clumpSigmaM,
        ...(s.scoreMod ? { scoreMod: s.scoreMod } : {})
      });
      let n50 = 0, n250 = 0, nNear = 0, near = Infinity;
      const pts = [];
      for (let i = 0; i < recs.length; i += 6) {
        const d = Math.hypot(recs[i] - cx, recs[i + 2] - cz);
        if (d < near) near = d;
        if (d <= 50) n50++;
        if (d <= s.meshM) nNear++;
        if (d <= 250) { n250++; pts.push([recs[i], recs[i + 2]]); }
      }
      // PT.10g grouping stats within 250 m: median nearest-neighbour distance
      // (10 m bucket grid) + share of 20x20 m cells holding any plant.
      let nnMed = -1, cellFrac = -1;
      if (pts.length > 1) {
        const cell = 10, grid = new Map();
        pts.forEach(([x, z], idx) => {
          const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push(idx);
        });
        const nns = pts.map(([x, z], idx) => {
          let best = Infinity;
          const gx = Math.floor(x / cell), gz = Math.floor(z / cell);
          for (let jx = gx - 1; jx <= gx + 1; jx++) for (let jz = gz - 1; jz <= gz + 1; jz++) {
            for (const q of grid.get(`${jx},${jz}`) ?? []) {
              if (q === idx) continue;
              const d = Math.hypot(pts[q][0] - x, pts[q][1] - z);
              if (d < best) best = d;
            }
          }
          return best;
        }).filter(Number.isFinite).sort((a, b) => a - b);
        if (nns.length) nnMed = nns[Math.floor(nns.length / 2)];
        const have = new Set(pts.map(([x, z]) => `${Math.floor((x - cx + 250) / 20)},${Math.floor((z - cz + 250) / 20)}`));
        let total = 0;
        for (let gz = 0; gz < 25; gz++) for (let gx = 0; gx < 25; gx++) {
          if (Math.hypot(-250 + gx * 20 + 10, -250 + gz * 20 + 10) <= 250) total++;
        }
        cellFrac = have.size / total;
      }
      const row = `${s.arm.padEnd(4)} ${s.name.padEnd(12)}: ${String(recs.length / 6).padStart(6)} in 768m,` +
        ` nearest ${near === Infinity ? '  -' : near.toFixed(0).padStart(4)} m, <=50 m ${String(n50).padStart(4)}` +
        `, near(<mesh) ${String(nNear).padStart(4)}, <=250 m ${String(n250).padStart(4)}` +
        `, NNmed ${nnMed < 0 ? '-' : nnMed.toFixed(2)} m, cell20 ${cellFrac < 0 ? '-' : cellFrac.toFixed(3)}`;
      process.stdout.write(`[bands] sites ${row}\n`);
    }
  }, 120000);
});
