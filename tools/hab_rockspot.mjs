/* hab_rockspot.mjs - where on the island does a ROCK GROUP stand in flowers?
 * (docs/G13_HABITAT.md 4 H4 needs a lab plot with 3-5 rocks in it)
 *
 * Purpose: the meadowSlope plot has no rock at all inside its 10 m square
 * (tools/hab_skirt.mjs: 8 rocks within 10 m, 0 inside), so the H4 gate - flowers
 * within 1.5 m of rocks at >= 2x open-ground density - has nothing to measure.
 * This walks the island on a coarse grid and, for each centre, asks the SAME
 * generator the game runs (`createRockScatter` over `CellScatter`) how many rocks
 * land in a 10 m square there, and asks `forbDensityAt` how flowery that square
 * is. It prints the best candidates: rocks AND flowers, on ground a player walks.
 *
 * Node only (src/world is pure data), like flower_map.mjs / hab_skirt.mjs.
 *
 * Usage:
 *   node tools/hab_rockspot.mjs [--step 80] [--half 5] [--seed 7] [--top 12]
 *                               [--maxSlope 22] [--centre x,z --radius 900]
 * One line per candidate: centre, rock count, mean forb density, mean slope,
 * mean height, and the share of the square that is bare ground.
 *
 * How to change safely: a scout, not a game path. The rock model count/size do
 * not move a placement (see hab_skirt.mjs), so the nominal single model is fine.
 * The score is a ranking, not a tuning number - it is not in TUNING.md. */
import { loadHabWorld, rockProbe } from './habWorld.mjs';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const seed = Number(arg('seed', 7));
const step = Number(arg('step', 80));
const half = Number(arg('half', 5));
const maxSlope = Number(arg('maxSlope', 22));
const topN = Number(arg('top', 12));
const centreArg = arg('centre', '');
const radius = Number(arg('radius', 900));

const world = await loadHabWorld(seed);
const { queryAt, splatWeights, createRockScatter, forbDensityAt, SCATTER_V1, FORBS_V1, WATER_V1, LOD_V1 } = world;

const rock = SCATTER_V1.rock;
const probe = rockProbe(world);
const scatter = createRockScatter(seed, 1, [{ heightM: 1, acrossM: 2 }], probe, rock);
const STRIDE = 13;
const cell = new Float32Array(rock.maxPerCell * STRIDE);
const W = LOD_V1.worldSizeM;
const RING = 1.5;

/** rocks inside the square, forb density, slope, height, bare share */
function survey(cx, cz) {
  const i0 = Math.floor((cx - half) / rock.cellM);
  const i1 = Math.floor((cx + half) / rock.cellM);
  const j0 = Math.floor((cz - half) / rock.cellM);
  const j1 = Math.floor((cz + half) / rock.cellM);
  const rocks = [];
  for (let ix = i0; ix <= i1; ix++) {
    for (let iz = j0; iz <= j1; iz++) {
      const n = scatter.generateCell(ix, iz, cell, 0);
      for (let k = 0; k < n; k++) {
        const o = k * STRIDE;
        const x = cell[o];
        const z = cell[o + 1];
        if (Math.abs(x - cx) <= half && Math.abs(z - cz) <= half) rocks.push([x, z]);
      }
    }
  }
  let forb = 0;
  let slope = 0;
  let h = 0;
  let bare = 0;
  let n = 0;
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const x = cx - half + ((i + 0.5) * (2 * half)) / 3;
      const z = cz - half + ((j + 0.5) * (2 * half)) / 3;
      const q = queryAt(world.field, probe.fields, x, z);
      const w = splatWeights(q);
      forb += forbDensityAt(q, w, FORBS_V1);
      slope += q.slopeDeg;
      h += world.field.heightAt(x, z);
      if (!w[0] || w[0].weight < 0.35) bare++;
      n++;
    }
  }
  const nearRock = (x, z) => rocks.some((r) => Math.hypot(r[0] - x, r[1] - z) <= RING);
  return {
    rocks: rocks.length,
    forb: forb / n,
    slope: slope / n,
    h: h / n,
    bare: bare / n,
    nearRock: nearRock(cx, cz)
  };
}

const cands = [];
const lo = centreArg ? -radius : -W / 2;
const hi = centreArg ? radius : W / 2;
const [ox, oz] = centreArg ? centreArg.split(',').map(Number) : [0, 0];
for (let x = ox + lo; x < ox + hi; x += step) {
  for (let z = oz + lo; z < oz + hi; z += step) {
    const s = survey(x, z);
    if (s.rocks < 2 || s.slope > maxSlope || s.forb <= 0) continue;
    if (s.h <= WATER_V1.seaLevelM) continue;
    cands.push({ x, z, ...s });
  }
}
/* rank: a group of rocks, in flowers, not on a wall, not on bare scree */
cands.sort((a, b) => b.rocks * b.forb * (1 - b.bare) - a.rocks * a.forb * (1 - a.bare));
console.log(`${cands.length} candidate squares (rocks >= 2, slope <= ${maxSlope}, forb > 0)`);
for (const c of cands.slice(0, topN)) {
  console.log(
    `${c.x.toFixed(0)},${c.z.toFixed(0)}  rocks ${c.rocks}  forb ${c.forb.toFixed(3)}  ` +
      `slope ${c.slope.toFixed(1)} deg  h ${c.h.toFixed(1)} m  bare ${(100 * c.bare).toFixed(0)} %`
  );
}
