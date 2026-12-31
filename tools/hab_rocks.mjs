/* hab_rocks.mjs - where the rocks are, and where a camera would stand to judge one.
 *
 * Purpose: R2 (planner 00:16) is about how a rock MEETS the ground, so a review
 * frame has to be placed from a real rock: 6 m for the silhouette, 2 m and a
 * standing eye for the foot. This walks the same `CellScatter` the renderer
 * streams (same seed, same DEM, same SCATTER_V1.rock, and - when the habitat lab
 * is armed - the same composition sink the renderer packs with), and prints the
 * rocks nearest a point with everything a cam string needs: the rock's own base
 * (the packed, SUNK height), the ground under it, its scale, and the ground 2 m
 * and 6 m back toward the query point, which are the two eye heights to shoot at.
 *
 * Usage: node tools/hab_rocks.mjs [--centre -1821,-4037] [--square 60] [--nearest 6]
 *                                 [--seed 7] [--lab 1]
 * Prints one line per rock. Node only, no GPU, no browser. Nothing is written. */
import { loadField } from './demField.mjs';
import { loadWorldModules } from './lib/ssrWorld.mjs';
import { plotArgs } from './lib/plotArgs.mjs';

/* the seed, the centre and the square come from the shared plot flags; this tool
 * looks at a smaller square because a rock cam is never far from the plot centre */
const { arg, seed, cx, cz, square } = plotArgs({ square: 60 });
const nearest = Number(arg('nearest', 6));

const { field } = await loadField(seed);
const W = await loadWorldModules();
const { MaterialFields } = W;
const flora = await W.srv.ssrLoadModule('/src/world/scatter/flora.ts');
const scat = await W.srv.ssrLoadModule('/src/world/scatter/scatter.ts');
const scatterCfg = await W.srv.ssrLoadModule('/src/config/scatter.ts');
const water = await W.srv.ssrLoadModule('/src/config/water.ts');
const gate = await W.srv.ssrLoadModule('/src/config/habitat/labLayerScore.ts');
const lab = await W.srv.ssrLoadModule('/src/config/habitatLab.ts');
W.srv.close();
/* the same sink the renderer packs with, when the lab is armed */
if (arg('lab', '1') === '1') lab.armHabitatLab(true, 'meadowSlope');
const cfg = gate.habitatRockSink(scatterCfg.SCATTER_V1.rock);
const height = field;
const probe = { height, fields: new MaterialFields(seed, height), seaLevelM: water.WATER_V1.seaLevelM };
const scatter = flora.createRockScatter(seed, 1, [{ heightM: 1, acrossM: 2 }], probe, cfg);

const { I_X, I_Z, I_H_FULL, I_SCALE, I_MODEL, INSTANCE_STRIDE } = scat;
const scratch = new Float32Array(cfg.maxPerCell * INSTANCE_STRIDE);
const c0x = Math.floor((cx - square / 2) / cfg.cellM);
const c0z = Math.floor((cz - square / 2) / cfg.cellM);
const nc = Math.round(square / cfg.cellM);
/* the manifest the renderer loads the models from: the instance scale multiplies
 * these, so the tool can say how far the rock's FACE is from its centre */
const manifest = await (await import('node:fs/promises')).readFile('public/models/rocks/manifest.json', 'utf8');
const MODELS = JSON.parse(manifest).models;
const MODEL_H = MODELS.map((m) => m.heightM);
const MODEL_R = MODELS.map((m) => m.radiusM);
const rocks = [];
for (let i = 0; i < nc; i++) {
  for (let j = 0; j < nc; j++) {
    const n = scatter.generateCell(c0x + j, c0z + i, scratch, 0);
    for (let k = 0; k < n; k++) {
      const o = k * INSTANCE_STRIDE;
      const x = scratch[o + I_X];
      const z = scratch[o + I_Z];
      rocks.push({
      d: Math.hypot(x - cx, z - cz),
      x,
      z,
      base: scratch[o + I_H_FULL],
      s: scratch[o + I_SCALE],
      m: scratch[o + I_MODEL]
    });
    }
  }
}
rocks.sort((a, b) => a.d - b.d);
console.log(
  `sinkFrac ${cfg.sinkFrac}  ${rocks.length} rocks in ${square} m of (${cx}, ${cz}); ` +
    `per rock: x, z, ground, sunk base, scale, then the ground 2 m / 6 m back toward the query point`
);
/* the ring of ground around each rock: the cam wants a spot that looks DOWN at
 * the foot, and the slope by the rock decides which side that is */
if (arg('dirs', '0') === '1') {
  for (const r of rocks.slice(0, Math.min(3, nearest))) {
    const at = (d, a) => field.heightAt(r.x + Math.cos(a) * d, r.z + Math.sin(a) * d);
    const ring = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
      const a = (k * Math.PI) / 4;
      return `${(a).toFixed(2)}:${at(2, a).toFixed(2)}/${at(6, a).toFixed(2)}`;
    });
    console.log(`ring (${r.x.toFixed(1)}, ${r.z.toFixed(1)}) ground ${field.heightAt(r.x, r.z).toFixed(2)} scale ${r.s.toFixed(2)}  yaw:ground@2m/6m  ${ring.join(' ')}`);
  }
}
/* A cam 2 m from the CENTRE of an 8 m boulder is inside it, so the two review
 * distances are measured from the stone's FACE: radius = model radius x instance
 * scale, and the eye is the ground there plus a standing 1.7 m. */
for (const r of rocks.slice(0, nearest)) {
  const ux = (cx - r.x) / (r.d || 1);
  const uz = (cz - r.z) / (r.d || 1);
  const face = MODEL_R[r.m] * r.s;
  /* the look direction is from the cam back to the rock, i.e. -u, and the game's
   * yaw is atan2(-dx, -dz), which is atan2(ux, uz) with no half turn. */
  const yaw = Math.atan2(ux, uz);
  const spot = (m) => {
    const d = face + m;
    const x = r.x + ux * d;
    const z = r.z + uz * d;
    const eye = field.heightAt(x, z) + 1.7;
    const pitch = Math.atan2(r.base + MODEL_H[r.m] * r.s * 0.5 - eye, d);
    return `${m} m eye ${eye.toFixed(2)} at (${x.toFixed(1)}, ${z.toFixed(1)}) yaw ${yaw.toFixed(3)} pitch ${pitch.toFixed(2)}`;
  };
  console.log(
    `(${r.x.toFixed(1)}, ${r.z.toFixed(1)})  d=${r.d.toFixed(1)}  model ${r.m} scale ${r.s.toFixed(2)} ` +
      `face r=${face.toFixed(2)}  ground ${field.heightAt(r.x, r.z).toFixed(2)} base ${r.base.toFixed(2)} ` +
      `top ${(r.base + MODEL_H[r.m] * r.s).toFixed(2)}  | ${spot(2)}  | ${spot(6)}`
  );
}
