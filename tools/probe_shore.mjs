/* probe_shore.mjs - throwaway: why does shore_fly.png hold flat pale squares
 * in the shallows? The false-colour shot proved the squares are DRAWN DRY by the
 * height texture itself (R = fine cut above sea = 1 across a whole cell), so the
 * question is the FIELD, not the shader. This compares the shipped field (seed 7 +
 * public/dem) with the same field with the DEM removed, over a grid around the
 * shore_fly eye, and counts what the shore band is made of:
 *   stepShare      - adjacent 2 m pairs that jump more than 15 cm, i.e. the staircase
 *                    the eye reads as a wall of flat cells. THIS is the R1e gate:
 *   flatBlockShare - 4 m cells whose own range is < 2 cm went UP with the shore tent,
 *                    because the DEM's coastal shelf really is flat and no smoothing
 *                    can un-flatten it.
 *   tidalShare     - samples within 0.3 m of the waterline
 *   slopeCm        - mean |h(p+2m) - h(p)| in cm, i.e. the relief the sea must cover
 * Run: node tools/probe_shore.mjs [seed]
 */
import { loadModules, readDemBytes } from './lib/ssrProbe.mjs';

const SEED = Number(process.argv[2] ?? 7);
const { HM, MT, SP, MF, DV, HV, DM, TG, WV } = await loadModules({
  HM: '/src/world/height/createField.ts',
  MT: '/src/config/materials.ts',
  SP: '/src/world/materials/splat.ts',
  MF: '/src/world/materials/fields.ts',
  DV: '/src/config/dem.ts',
  HV: '/src/world/height/height.ts',
  DM: '/src/world/dem/demMap.ts',
  TG: '/src/config/terrain.ts',
  WV: '/src/config/water.ts'
});

const sea = WV.WATER_V1.seaLevelM;
const dem = DM.decodeDem(readDemBytes());
const withDem = HM.createHeightField(SEED, dem);
const noDem = new HV.HeightV1(SEED, TG.HEIGHT_V1, TG.STRATA_V1, null);

const [cx, cz] = [-2950, -700]; // the shore_fly / sea_shore eye
const HALF = 150; // metres each way
const STEP = 2; // metres
const BLOCK = 4; // metres, the DEM's own texel size

function stats(field) {
  let n = 0;
  let tidal = 0;
  let slopeSum = 0;
  let step = 0;
  const blocks = new Map();
  for (let x = cx - HALF; x <= cx + HALF; x += STEP) {
    for (let z = cz - HALF; z <= cz + HALF; z += STEP) {
      const y = field.heightAt(x, z);
      n++;
      if (Math.abs(y - sea) < 0.3) tidal++;
      const dh = field.heightAt(x + STEP, z) - y;
      slopeSum += Math.abs(dh);
      if (Math.abs(dh) > 0.15) step++;
      const k = `${Math.floor(x / BLOCK)},${Math.floor(z / BLOCK)}`;
      const b = blocks.get(k);
      if (b) {
        b.min = Math.min(b.min, y);
        b.max = Math.max(b.max, y);
      } else blocks.set(k, { min: y, max: y });
    }
  }
  let flat = 0;
  for (const b of blocks.values()) if (b.max - b.min < 0.02) flat++;
  return {
    samples: n,
    tidalShare: +(tidal / n).toFixed(3),
    stepShare: +(step / n).toFixed(3),
    flatBlockShare: +(flat / blocks.size).toFixed(3),
    slopeCm: +((100 * slopeSum) / n).toFixed(1)
  };
}

console.log('with DEM   ', JSON.stringify(stats(withDem)));
DV.DEM_V1.shoreTopM = 0; // the raw grid: the shore band off, i.e. exactly R1d's field
console.log('tent OFF   ', JSON.stringify(stats(withDem)), '<- the square-artifact field');
console.log('no DEM     ', JSON.stringify(stats(noDem)));
// A few samples across the waterline, to see the shape the sea has to cover.
for (const d of [-40, -20, -8, -2, 0, 2, 8, 20, 40]) {
  const x = cx + d;
  console.log(
    `x=${x} z=${cz}  dem ${withDem.heightAt(x, cz).toFixed(3)}  plain ${noDem
      .heightAt(x, cz)
      .toFixed(3)}`
  );
}

// --- R1e item 2: "multiply the sand mask by the splat sand
// weight, else sand keeps painting the moss band". Measure that weight across the
// shore band before wiring it into the shader: if the beach itself does not score as
// sand, a straight multiply would delete the beach instead of the moss.
// (MT / SP loaded above, while the vite server is still up)
const SAND = MT.MAT_LAYER.sand;
console.log(
  'layers:',
  MT.MATERIALS_V1.map((m, i) => `${i}=${m.id}`).join(' '),
  '| sand layer =',
  SAND
);
const fields = new MF.MaterialFields(SEED, withDem);
for (let x = cx - 120; x <= cx + 120; x += 15) {
  const y = withDem.heightAt(x, cz);
  const q = SP.queryAt(withDem, fields, x, cz);
  const w = SP.splatWeights(q);
  const sandW = w.find((e) => e.layer === SAND)?.weight ?? 0;
  const top = w
    .map((e) => `${MT.MATERIALS_V1[e.layer].id}:${e.weight.toFixed(2)}`)
    .join(' ');
  console.log(
    `x=${x} h-sea=${(y - sea).toFixed(2)} slope=${q.slopeDeg.toFixed(1)} sand=${sandW.toFixed(2)} | ${top}`
  );
}
