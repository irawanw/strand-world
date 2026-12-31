/* flower_map.mjs - the composition map: does the meadow COMPOSITION read the
 * way docs/G10_FLOWERS.md wants, without a GPU?
 *
 * Purpose: a composition change costs seconds and no render. One 600 x 600 m
 * square, one pixel per 2 m cell (the forb bake's own cell size): grey hill
 * shade underneath, then white for daisy, pale blue for yarrow, yellow for
 * dandelion, alpha set by the species weight. `--lab` measures the ARMED composition. stdout prints the numbers the doc
 * gates on: the share of cells each species covers, the drift LENGTH/WIDTH of
 * the biggest drift on that square, the straggler share outside every drift,
 * and the share of the square that stays bare meadow.
 *
 * Node only: src/world is pure data and createHeightField / MaterialFields run
 * without three.js, so this is safe on any box (no Chrome, no WebGL).
 *
 * Usage:
 *   node tools/flower_map.mjs --name meadow_ref01 --centre -1837,-4069
 *   node tools/flower_map.mjs --name hill_g5 --centre -2171,-3980 [--square 600]
 *       [--seed 7] [--cell 2] [--out bench/flowers] [--noPng]
 * Output: <out>/<name>.png plus one line per species on stdout.
 *
 * Invariants: the weights come from src/world/scatter/flowerField.ts with
 * `enabled` forced on - the SAME function the bake runs, so a map that reads
 * right is a meadow that draws right. Nothing here is written into the repo
 * except the PNG under --out.
 * How to change safely: drift LENGTH/WIDTH are mean run lengths of the mask
 * above 0.5 - along the contour (down the Z rows) over across it (along X) -
 * measured identically in flowerField.test.ts. Changing the threshold or the
 * measure moves the printed numbers, so re-measure before quoting old ones. */
import { mkdir } from 'node:fs/promises';
import sharp from 'sharp';
import { loadField } from './demField.mjs';
import { bakeForbCell as bakeForbCellShared } from './lib/forbBake.mjs';
import { loadWorldModules } from './lib/ssrWorld.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
/* five species, not three: the lab can now PLANT a parked one (a layer
 * may say `planted`, config/habitat/flowerBridge.ts), and a tool that loops to 3
 * silently measures a meadow with a species missing - which is the worst kind of
 * wrong answer because it looks like an answer. The fifth row is the grass plume
 * (R2 CP2.7, species 4, the dry-straw colour of its baked card). */
const NAMES = ['dandelion', 'daisy', 'yarrow', 'poppy', 'grassPlume'];
/* the doc's palette: yellow dandelion, white daisy, pale blue yarrow, red poppy */
const COLOUR = [
  [255, 214, 64],
  [250, 250, 250],
  [150, 190, 255],
  [226, 42, 32],
  [214, 190, 120]
];

/** The run of the mask through one cell along a unit direction (dx, dz), in
 * cells: walk both ways, snapping to the nearest cell each step. */
function runThrough(rows, cols, mask, thr, i, j, dx, dz) {
  const on = (a, b) => a >= 0 && b >= 0 && a < rows && b < cols && mask[a * cols + b] > thr;
  let n = 1;
  for (const s of [1, -1]) {
    for (let t = 1; t <= 40; t++) {
      if (!on(Math.round(i + s * t * dz), Math.round(j + s * t * dx))) break;
      n++;
    }
  }
  return n;
}

/** Drift LENGTH and WIDTH in metres, measured along the LOCAL contour: from
 * every masked cell walk along the contour (perpendicular to the height
 * gradient) for the length and along the gradient for the width. Row/column
 * runs cannot do this on real ground - a band that runs along X in one corner
 * and along Z in another measures as blobs there - so this is the measure the
 * doc's "30-60 m long, 8-15 m wide" is about. The unit test measures the same
 * quantity on a plane whose contour happens to be the Z axis. */
function driftSize(rows, cols, mask, gradX, gradZ, thr, cellM) {
  let len = 0;
  let wid = 0;
  let n = 0;
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const k = i * cols + j;
      if (mask[k] <= thr) continue;
      const gx = gradX[k];
      const gz = gradZ[k];
      const m = Math.hypot(gx, gz);
      // flat ground: the drift follows no contour, so it counts as round
      const cx = m > 1e-4 ? -gz / m : 1;
      const cz = m > 1e-4 ? gx / m : 0;
      len += runThrough(rows, cols, mask, thr, i, j, cx, cz);
      wid += runThrough(rows, cols, mask, thr, i, j, gx / (m || 1), gz / (m || 1));
      n++;
    }
  }
  if (n === 0) return { lengthM: 0, widthM: 0, lw: 0 };
  const l = (len / n) * cellM;
  const w = (wid / n) * cellM;
  return { lengthM: l, widthM: w, lw: w > 0 ? l / w : 0 };
}

const name = arg('name', 'square');
const seed = Number(arg('seed', 7));
const square = Number(arg('square', 600));
const cellM = Number(arg('cell', 2));
const outDir = arg('out', 'bench/flowers');
const noPng = argv.includes('--noPng');
const [cx, cz] = arg('centre', '-1837,-4069').split(',').map(Number);
const N = Math.round(square / cellM);
const { field } = await loadField(seed);
/* one vite SSR server for every module, so the noise classes are the same
 * objects in flowerField and in fields (tools/lib/ssrWorld.mjs) */
const W = await loadWorldModules();
const { srv, queryAt, splatWeights, MaterialFields, ff, FLOWER_COMPOSITION_V1, forbDensityAt, forbPlants, FORBS_V1 } = W;
/* the map always shows the composition, whatever the shipped switch says.
 * `--lab` goes one step further and asks the SAME bridge the running lab asks
 * (config/habitat/flowerBridge.ts + the meadowSlope composition), so the numbers
 * printed are the numbers the lab draws - including a species the shipped table
 * parks, which is the whole point of R4. Off, the shipped map is measured. */
const LAB = argv.includes('--lab');
const base = LAB
  ? (await W.srv.ssrLoadModule('/src/config/habitat/flowerBridge.ts')).flowerCompositionWithLayers(
      FLOWER_COMPOSITION_V1,
      (await srv.ssrLoadModule('/src/config/habitat/compositions/meadowSlope.ts')).MEADOW_SLOPE_V1
    )
  : FLOWER_COMPOSITION_V1;
const cfg = { ...base, enabled: true };
const fields = new MaterialFields(seed, field);
W.srv.close();

const x0 = cx - square / 2;
const z0 = cz - square / 2;
const drift = NAMES.map(() => new Float32Array(N * N));
const weight = NAMES.map(() => new Float32Array(N * N));
let hMin = Infinity;
let hMax = -Infinity;
const hs = new Float32Array(N * N);
/** the ground height in METRES for the --top print (`hs` is hillshade 0-1, not a
 * height - the first F2 camera landed in the sea because it read hillshade) */
const elev = new Float32Array(N * N);
const gsx = new Float32Array(N * N);
const gsz = new Float32Array(N * N);
for (let i = 0; i < N; i++) {
  for (let j = 0; j < N; j++) {
    const x = x0 + (j + 0.5) * cellM;
    const z = z0 + (i + 0.5) * cellM;
    const h = field.heightAt(x, z);
    hMin = Math.min(hMin, h);
    hMax = Math.max(hMax, h);
    const s = 1;
    const gx = (field.heightAt(x + s, z) - field.heightAt(x - s, z)) / (2 * s);
    const gz = (field.heightAt(x, z + s) - field.heightAt(x, z - s)) / (2 * s);
    const q = queryAt(field, fields, x, z);
    gsx[i * N + j] = gx;
    gsz[i * N + j] = gz;
    const cell = { h, slopeDeg: q.slopeDeg, moisture: q.moisture, curvature: q.curvature, gx, gz };
    const w = ff.flowerWeightsAt(seed, x, z, cell, cfg);
    for (let k = 0; k < NAMES.length; k++) {
      weight[k][i * N + j] = w[k];
      drift[k][i * N + j] = ff.driftAt(ff.flowerQuery(seed, NAMES[k], x, z, cell, cfg));
    }
    /* hill shade: a flat lambert from the north-west, the same light the maps
     * have always used, so the relief reads under the colour. */
    const n = Math.sqrt(1 + gx * gx + gz * gz);
    hs[i * N + j] = Math.max(0, Math.min(1, (1 - 0.55 * (-gx / n) + 0.35 * (-gz / n)) / 1.9));
    elev[i * N + j] = h;
  }
}

const rgba = Buffer.alloc(N * N * 4);
for (let i = 0; i < N; i++) {
  for (let j = 0; j < N; j++) {
    const k = i * N + j;
    const g = Math.round(28 + 150 * hs[k]);
    let r = g;
    let gg = g;
    let b = g;
    let a = 255;
    for (let s = 0; s < NAMES.length; s++) {
      const w = weight[s][k];
      if (w <= 0.02) continue;
      const t = Math.min(1, w * 1.35);
      r = r * (1 - t) + COLOUR[s][0] * t;
      gg = gg * (1 - t) + COLOUR[s][1] * t;
      b = b * (1 - t) + COLOUR[s][2] * t;
    }
    const o = k * 4;
    rgba[o] = Math.round(r);
    rgba[o + 1] = Math.round(gg);
    rgba[o + 2] = Math.round(b);
    rgba[o + 3] = a;
  }
}

/* ---- the numbers the doc gates on ---- */
let bare = 0;
let any = 0;
let clumps = 0;
for (let k = 0; k < N * N; k++) {
  let tot = 0;
  for (let s = 0; s < NAMES.length; s++) tot += weight[s][k];
  if (tot > 0) any++;
  if (tot > cfg.clumpRateMax) clumps++;
  if (tot <= 0.02) bare++;
}
console.log(
  `${name} square ${square} m at (${cx}, ${cz}) seed ${seed}: ` +
    `h ${hMin.toFixed(0)}..${hMax.toFixed(0)} m, ` +
    `cells with a species ${(100 * any) / (N * N) === 0 ? '0.0' : ((100 * any) / (N * N)).toFixed(1)}%, ` +
    `at the clump cap ${((100 * clumps) / (N * N)).toFixed(1)}%, ` +
    `bare meadow ${((100 * bare) / (N * N)).toFixed(1)}%`
);
for (let s = 0; s < NAMES.length; s++) {
  const w = weight[s];
  const d = drift[s];
  let covered = 0;
  let sum = 0;
  let strag = 0;
  for (let k = 0; k < N * N; k++) {
    sum += w[k];
    if (w[k] > 0.25) covered++;
    if (d[k] < 0.02 && w[k] > 0.02) strag++;
  }
  const p = driftSize(N, N, d, gsx, gsz, 0.5, cellM);
  const planted = cfg.species[NAMES[s]].planted ? 'planted' : 'PARKED';
  console.log(
    `  ${NAMES[s].padEnd(10)} ${planted}  cover ${((100 * covered) / (N * N)).toFixed(1)}%  ` +
      `mean w ${(sum / (N * N)).toFixed(3)}  ` +
      `drift ${p.lengthM.toFixed(0)} m long x ${p.widthM.toFixed(0)} m wide (L/W ${p.lw.toFixed(1)})  ` +
      `stragglers ${((100 * strag) / (N * N)).toFixed(2)}%`
  );
}
/* --top N: the N densest cells with their world position and ground height, so
 * a camera can be placed in a REAL clump (F2) instead of guessing a coordinate. */
const top = Number(arg('top', 0));
if (top > 0) {
  const cells = [];
  for (let k = 0; k < N * N; k++) {
    let best = 0;
    let bi = -1;
    for (let s = 0; s < NAMES.length; s++) {
      if (weight[s][k] > best) {
        best = weight[s][k];
        bi = s;
      }
    }
    if (best > 0.25) cells.push({ k, s: NAMES[bi], w: best });
  }
  cells.sort((a, b) => b.w - a.w);
  for (const c of cells.slice(0, top)) {
    const x = x0 + (c.k % N + 0.5) * cellM;
    const z = z0 + (Math.floor(c.k / N) + 0.5) * cellM;
    console.log(
      `  top ${c.s.padEnd(10)} w ${c.w.toFixed(2)} at (${x.toFixed(1)}, ${z.toFixed(1)}) h ${elev[c.k].toFixed(1)}`
    );
  }
}
/* --plants N: the N cells that ACTUALLY host a clump. The weight map says where
 * a species could grow; a clump also needs the per-cell RNG draw, so a camera
 * parked on a high-weight cell can still see nothing. Prints the plant count,
 * the mean stem height and head diameter of each clump (F2 camera placement and
 * the size table). */
const wantPlants = Number(arg('plants', 0));
/* --census 1: bake EVERY cell of the square (not just the first N clumps) and
 * print the plant count PER SPECIES - the field-bake proof that a parked
 * species really seats zero instances. */
const census = Number(arg('census', 0));
if (wantPlants > 0 || census > 0) {
  /* the same maths as render/veg/forbCells.ts bakeForbCell, from the world-only
   * modules: the SSR graph hangs on anything imported from render/. */
  /* the ONE copy of the CPU bake twin, shared with tools/hab_heads.mjs */
  const bakeDeps = {
    queryAt,
    splatWeights,
    flowerWeightsAt: ff.flowerWeightsAt,
    forbDensityAt,
    forbPlants
  };
  const bakeForbCell = (sd, height, flds, fcfg, cx, cz, cm, minSeatY, comp) =>
    bakeForbCellShared(bakeDeps, sd, height, flds, fcfg, cx, cz, cm, minSeatY, comp);

  const fc = FORBS_V1.window.cellM;
  const c0x = Math.floor(x0 / fc);
  const c0z = Math.floor(z0 / fc);
  const nc = Math.round(square / fc);
  let shown = 0;
  let total = 0;
  let clumps = 0;
  const spTot = NAMES.map(() => 0);
  for (let i = 0; i < nc; i++) {
    for (let j = 0; j < nc; j++) {
      const c = bakeForbCell(seed, field, fields, FORBS_V1, c0x + j, c0z + i, fc, 0, cfg);
      if (c.plants.length === 0) continue;
      clumps++;
      total += c.plants.length;
      for (const p of c.plants) spTot[p.species] += 1;
      if (shown >= wantPlants) continue;
      const stem = c.plants.reduce((a, p) => a + p.stemH, 0) / c.plants.length;
      const head = c.plants.reduce((a, p) => a + p.headD, 0) / c.plants.length;
      console.log(
        `  clump ${String(c.plants.length).padStart(2)} plants at (${c.x0.toFixed(1)}, ${c.z0.toFixed(1)}) ` +
          `h ${c.h0.toFixed(1)} stem ${stem.toFixed(3)} m head ${head.toFixed(4)} m`
      );
      shown++;
    }
  }
  if (wantPlants > 0) {
    console.log(`  ${shown} clumps, ${total} plants in the first ${square} m rows scanned`);
  }
  if (census > 0) {
    const per = NAMES.map((n, i) => `${n} ${spTot[i]}`).join(', ');
    console.log(`  census ${square} m: ${clumps} clumps, ${total} plants - ${per}`);
  }
}

if (!noPng) {
  await mkdir(outDir, { recursive: true });
  const file = `${outDir}/${name}.png`;
  await sharp(rgba, { raw: { channels: 4, width: N, height: N } }).png().toFile(file);
  console.log(`  wrote ${file} (${N} x ${N} px, 1 px = ${cellM} m)`);
}
