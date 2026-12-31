/* hab_cam.mjs - solve a camera FROM a rock, instead of guessing one near it.
 *
 * Purpose: R2c (planner 01:53). The last sheet had one camera inside a boulder
 * and one with the rock at the frame edge, because the cam strings were written
 * by hand from a rock list. This walks the SAME rock index the renderer streams
 * (same seed, DEM, model list and per-instance footprint) and solves the pose:
 * the eye stands `--dist` metres out from the stone's FACE, on the terrain, at
 * `--eye` metres above that ground; the heading is solved so the stone's MIDDLE
 * sits in the centre of the frame; and a pose is REJECTED when the eye is inside
 * any rock's footprint (the index answers edge distance, so `distanceM(eye) <= 0`
 * means "inside a stone"), below sea, or on ground more than `--step` metres
 * above or below the rock's own ground (a pose looking up or down a bank shows
 * no contact). Prints one cam string per rock, ready for tools/golden.mjs.
 *
 * Usage: node tools/hab_cam.mjs [--centre x,z] [--square 60] [--dist 6] [--eye 1.7]
 *                               [--min-face 1.2] [--step 3] [--limit 4] [--seed 7]
 * Node only, no GPU, nothing written. */
import { loadField } from './demField.mjs';
import { loadWorldModules } from './lib/ssrWorld.mjs';
import { plotArgs } from './lib/plotArgs.mjs';

const { arg, seed, cx, cz, square } = plotArgs({ square: 60 });
const distM = Number(arg('dist', '6'));
const eyeM = Number(arg('eye', '1.7'));
const minFace = Number(arg('min-face', '1.2'));
const stepM = Number(arg('step', '3'));
const limit = Number(arg('limit', '4'));
/* the compass bearings to try, in eighths of a turn, nearest the plot centre first */
const BEARINGS = 16;
/* the share of a stone's face radius above its own ground that the lens centres on */
const AIM_FRAC = 0.5;

/* the ground is sampled into a plain grid BEFORE the world modules load: once the
 * SSR world and its MaterialFields are up, `field.heightAt` starts answering from
 * some other tile (a metre or two of the square came back 5 m low, which put a
 * solved camera under the sea), and a cam string is only worth having if its eye
 * height is the height the renderer will actually draw. Bilinear over a 1 m grid
 * is what the DEM gives us anyway. */
const { field } = await loadField(seed);
const SPAN_M = square + 64;
const G0X = Math.floor(cx - SPAN_M / 2);
const G0Z = Math.floor(cz - SPAN_M / 2);
const GN = Math.round(SPAN_M) + 1;
const groundGrid = new Float32Array(GN * GN);
for (let j = 0; j < GN; j++) {
  for (let i = 0; i < GN; i++) groundGrid[j * GN + i] = field.heightAt(G0X + i, G0Z + j);
}
/** Bilinear read of that grid, in world metres. */
function groundAt(x, z) {
  const fx = x - G0X;
  const fz = z - G0Z;
  const i = Math.max(0, Math.min(GN - 2, Math.floor(fx)));
  const j = Math.max(0, Math.min(GN - 2, Math.floor(fz)));
  const u = Math.max(0, Math.min(1, fx - i));
  const v = Math.max(0, Math.min(1, fz - j));
  const a = groundGrid[j * GN + i];
  const b = groundGrid[j * GN + i + 1];
  const c = groundGrid[(j + 1) * GN + i];
  const d = groundGrid[(j + 1) * GN + i + 1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const W = await loadWorldModules();
const { MaterialFields } = W;
const flora = await W.srv.ssrLoadModule('/src/world/scatter/flora.ts');
const scat = await W.srv.ssrLoadModule('/src/world/scatter/scatter.ts');
const ridx = await W.srv.ssrLoadModule('/src/world/scatter/rockIndex.ts');
const rockModels = await W.srv.ssrLoadModule('/src/config/habitat/rockModels.ts');
const scatterCfg = await W.srv.ssrLoadModule('/src/config/scatter.ts');
const water = await W.srv.ssrLoadModule('/src/config/water.ts');
const lab = await W.srv.ssrLoadModule('/src/config/habitatLab.ts');
const gate = await W.srv.ssrLoadModule('/src/config/habitat/labLayerScore.ts');
W.srv.close();

lab.armHabitatLab(true, 'meadowSlope');
const cfg = gate.habitatRockSink(scatterCfg.SCATTER_V1.rock);
const models = rockModels.ROCK_MODELS;
const radii = models.map((m) => m.radiusM);
const sizes = models.map((m) => ({ heightM: m.heightM, acrossM: m.radiusM + m.radiusM }));
const probe = { height: field, fields: new MaterialFields(seed, field), seaLevelM: water.WATER_V1.seaLevelM };
const scatter = flora.createRockScatter(seed, sizes.length, sizes, probe, cfg);
const index = ridx.createRockIndex(scatter, {
  cellM: cfg.cellM,
  maxPerCell: cfg.maxPerCell,
  reachM: cfg.maxPerCell * cfg.scaleMax,
  radiiM: radii,
  scaleMax: cfg.scaleMax
});

/* every rock in the square, with the numbers a frame needs */
const { I_X, I_Z, I_SCALE, I_MODEL, INSTANCE_STRIDE } = scat;
const scratch = new Float32Array(cfg.maxPerCell * INSTANCE_STRIDE);
const rocks = [];
const c0x = Math.floor((cx - square / 2) / cfg.cellM);
const c0z = Math.floor((cz - square / 2) / cfg.cellM);
const nc = Math.round(square / cfg.cellM);
for (let i = 0; i < nc; i++) {
  for (let j = 0; j < nc; j++) {
    const n = scatter.generateCell(c0x + j, c0z + i, scratch, 0);
    for (let k = 0; k < n; k++) {
      const o = k * INSTANCE_STRIDE;
      const s = scratch[o + I_SCALE];
      const model = scratch[o + I_MODEL] ?? 0;
      const face = radii[model] * s;
      if (face < minFace) continue;
      const x = scratch[o + I_X];
      const z = scratch[o + I_Z];
      const ground = groundAt(x, z);
      /* where to point the lens. The manifest height times the instance scale is
       * the honest number, but a stone sunk 0.65 of itself shows a crown whose
       * height tracks its FOOTPRINT far more closely than its authored height,
       * and the only thing this pose has to get right is that the whole stone and
       * the ground under it are inside the frame: aim at half the face radius
       * above the ground it stands on. */
      const top = ground + face * AIM_FRAC;
      rocks.push({ x, z, face, ground, top, d: Math.hypot(x - cx, z - cz) });
    }
  }
}
for (const r of rocks) {
  r.ground = groundAt(r.x, r.z);
  r.top = r.ground + r.face * AIM_FRAC;
}
rocks.sort((a, b) => a.d - b.d);

/** The yaw that puts (rx,rz) dead centre when the eye stands at (ex,ez): the
 * engine's zero heading looks down -Z, so the sign is minus the look vector. */
function yawTo(ex, ez, rx, rz) {
  return Math.atan2(ex - rx, ez - rz);
}

const out = [];
for (const r of rocks) {
  if (out.length >= limit) break;
  const stand = r.face + distM;
  for (let b = 0; b < BEARINGS; b++) {
    const a = (b / BEARINGS) * Math.PI * 2;
    const ex = r.x + Math.sin(a) * stand;
    const ez = r.z + Math.cos(a) * stand;
    const g = groundAt(ex, ez);
    if (g <= probe.seaLevelM) continue;
    if (Math.abs(g - r.ground) > stepM) continue;
    /* the eye must be OUTSIDE every stone's footprint, not just this one */
    if (index.distanceM(ex, ez) <= 0) continue;
    const ex2 = ex;
    const ez2 = ez;
    const eye = g + eyeM;
    /* look at the stone's middle so the whole rock, and the contact under it,
     * are inside the frame; the distance is horizontal, the pitch is negative
     * (down) when the eye is above the target. */
    const aimY = r.ground + (r.top - r.ground) * 0.5;
    const horiz = Math.hypot(r.x - ex2, r.z - ez2);
    const pitch = Math.atan2(aimY - eye, horiz);
    out.push({
      name: `r${out.length + 1}`,
      cam: `${ex2.toFixed(1)},${ez2.toFixed(1)},${eye.toFixed(2)},${yawTo(ex2, ez2, r.x, r.z).toFixed(3)},${pitch.toFixed(2)},8.40`,
      note: `rock at (${r.x.toFixed(1)},${r.z.toFixed(1)}) face ${r.face.toFixed(2)} m, ground ${r.ground.toFixed(2)}, top ${r.top.toFixed(2)}; eye ${distM} m off the FACE at bearing ${(a * (180 / Math.PI)).toFixed(0)} deg, ground ${g.toFixed(2)}, edge distance to the nearest stone ${index.distanceM(ex2, ez2).toFixed(2)} m (must be positive).`
    });
    break;
  }
}
console.log(`dist ${distM} eye ${eyeM} minFace ${minFace}: ${rocks.length} rocks over ${minFace} m face in ${square} m of (${cx}, ${cz}); ${out.length} solved poses`);
for (const c of out) console.log(`${c.name}  ${c.cam}\n    ${c.note}`);
