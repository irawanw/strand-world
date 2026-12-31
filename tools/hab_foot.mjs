/* hab_foot.mjs - does the rock's foot ring actually get written into the mask?
 *
 * Purpose: R2b (planner 01:17) says the foot must READ, and a plate cannot say
 * which of the three links broke - the index (edge distance), the mask fill
 * (bytes in the window) or the shader (uniforms bound). This runs the FIRST TWO
 * in Node, with the real classes and the armed lab, and prints the foot-channel
 * bytes across a line through a rock: a row of zeros where the ring should be is
 * a CPU bug, bytes that are fine mean the pixels are a shader/binding problem.
 *
 * Usage: node tools/hab_foot.mjs [--centre x,z] [--rock 2]
 * Prints a grid. Node only, no GPU, nothing written. */
import { loadField } from './demField.mjs';
import { loadWorldModules } from './lib/ssrWorld.mjs';
import { plotArgs } from './lib/plotArgs.mjs';

const { seed, cx, cz } = plotArgs({ square: 24 });
const { field } = await loadField(seed);
const W = await loadWorldModules();
const { MaterialFields } = W;
const flora = await W.srv.ssrLoadModule('/src/world/scatter/flora.ts');
const ridx = await W.srv.ssrLoadModule('/src/world/scatter/rockIndex.ts');
const skirt = await W.srv.ssrLoadModule('/src/world/habitat/skirt.ts');
const scatterCfg = await W.srv.ssrLoadModule('/src/config/scatter.ts');
const water = await W.srv.ssrLoadModule('/src/config/water.ts');
const lab = await W.srv.ssrLoadModule('/src/config/habitatLab.ts');
const gate = await W.srv.ssrLoadModule('/src/config/habitat/labLayerScore.ts');
const assets = await W.srv.ssrLoadModule('/src/config/habitat/assets.ts');
const maskMod = await W.srv.ssrLoadModule('/src/render/scatter/rockSkirtMask.ts');
const mw = await W.srv.ssrLoadModule('/src/render/shared/maskWindow.ts');
W.srv.close();

lab.armHabitatLab(true, 'meadowSlope');
const comp = lab.habitatLabComposition();
const foot = gate.habitatRockFoot(comp?.rockSkirt.rockSlot ?? '');
console.log('foot:', JSON.stringify(foot));
const cfg = gate.habitatRockSink(scatterCfg.SCATTER_V1.rock);
const models = assets.HABITAT_ASSETS_V1[comp.rockSkirt.rockSlot]?.models ?? [];
const sizes = models.map((m) => ({ heightM: m.heightM, acrossM: m.radiusM + m.radiusM }));
const probe = { height: field, fields: new MaterialFields(seed, field), seaLevelM: water.WATER_V1.seaLevelM };
const scatter = flora.createRockScatter(seed, sizes.length || 1, sizes, probe, cfg);
const radii = models.map((m) => m.radiusM);
const ringMaxM = Math.max(comp.rockSkirt.ringMaxM, foot?.ringM ?? 0);
const index = ridx.createRockIndex(scatter, {
  cellM: cfg.cellM,
  maxPerCell: cfg.maxPerCell,
  reachM: ringMaxM + Math.max(...radii, 0) * cfg.scaleMax,
  radiiM: radii,
  scaleMax: cfg.scaleMax
});
const mask = new maskMod.RockSkirtMask();
mask.reanchor(cx, cz);
const shape = { distance: index, ringMinM: comp.rockSkirt.ringMinM, ringMaxM: comp.rockSkirt.ringMaxM };
mask.fill(shape, foot ? { ringMinM: 0, ringMaxM: foot.ringM, jitterFrac: foot.jitterFrac } : undefined);
/* read the window across the row through the plot centre: R shelter, G foot */
const { MASK_TEXELS } = mw;
const row = MASK_TEXELS >> 1;
let outR = '';
let outG = '';
for (let i = 0; i < MASK_TEXELS; i++) {
  const o = (row * MASK_TEXELS + i) * mask.channels;
  outR += mask.data[o] > 200 ? '#' : mask.data[o] > 40 ? '+' : mask.data[o] > 0 ? '.' : ' ';
  outG += mask.data[o + 1] > 200 ? '#' : mask.data[o + 1] > 40 ? '+' : mask.data[o + 1] > 0 ? '.' : ' ';
}
/* R2c (planner 01:53) proof: after a reanchor at the cam, the window uniform MUST
 * hold the cam - print the window and whether the cam is inside it. */
const win = [mask.originX, mask.originZ, mask.sizeM];
const inside = win[0] <= cx && cx <= win[0] + win[2] && win[1] <= cz && cz <= win[1] + win[2];
console.log('uSkirtWin', win.join(','), 'cam inside:', inside, 'needsReanchor(cam)', mask.needsReanchor(cx, cz));
console.log('R shelter', outR);
console.log('G foot   ', outG);
/* where the bytes actually are, in world metres */
let hot = -1;
let hotAt = null;
let minX = 1e9;
let maxX = -1e9;
let minZ = 1e9;
let maxZ = -1e9;
for (let j = 0; j < MASK_TEXELS; j++) {
  for (let i = 0; i < MASK_TEXELS; i++) {
    const o = (j * MASK_TEXELS + i) * mask.channels;
    if (mask.data[o + 1] <= 40) continue;
    const x = mw.maskCentreX(mask.originX, i);
    const z = mw.maskCentreZ(mask.originZ, j);
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    if (mask.data[o + 1] > hot) { hot = mask.data[o + 1]; hotAt = [x, z]; }
  }
}
console.log('origin', mask.originX, mask.originZ, 'size', mask.sizeM);
console.log('G bbox x', minX.toFixed(1), maxX.toFixed(1), 'z', minZ.toFixed(1), maxZ.toFixed(1), 'hot', hot, hotAt);
console.log('distance at hot', index.distanceM(hotAt[0], hotAt[1]).toFixed(2));
console.log('distance at centre', index.distanceM(cx, cz).toFixed(2), 'influence', skirt.skirtInfluence({...shape, ringMinM: 0, ringMaxM: foot.ringM}, cx, cz).toFixed(2));
