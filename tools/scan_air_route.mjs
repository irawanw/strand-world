/* scan_air_route.mjs - throwaway scout for the PLANNER's (A) step: pick the
 * REALISTIC aerial bench route (80 m/s at FLY_ALTITUDE_M, ~1.6 km in 20 s).
 *
 * The old bench route teleports through all 44 poses, so it measures a frame
 * nobody ever plays. A player route must be a smooth flight that crosses the
 * content transition (sea -> shore -> palms -> hills), because that is where
 * streaming, the sea passes and the scatter all cost at once.
 *
 * The path is a constant-turn-rate arc, integrated in closed form:
 *   heading h(t) = h0 + omega*t, forward = (-sin h, -cos h)  (App pose convention)
 *   x(t) = x0 + (v/omega) * (cos(h0+omega*t) - cos(h0))
 *   z(t) = z0 - (v/omega) * (sin(h0+omega*t) - sin(h0))
 * so the scan costs no integration error and matches flight.ts exactly.
 *
 * Score, in order: crosses the shoreline, spends 25-60 % of its length over
 * water, reaches >= 120 m of ground relief (that is the LOD/skyline load), and
 * stays inside the baked DEM window.
 *
 * Run: node tools/scan_air_route.mjs [seed]
 *      PROFILE=1 node tools/scan_air_route.mjs  - print the splat/grass profile of
 *      the CANDIDATES below every 100 m instead of scanning (the content check:
 *      a route with no grass or shore in its middle third is not a player route).
 * Not part of any npm script; the chosen numbers go in src/config/bench.ts.
 */
import fs from 'node:fs';
import { createServer } from 'vite';

const SEED = Number(process.argv[2] ?? 7);

const SPEED = 80; // m/s, the agreed cruise
const SECONDS = 20;
const METRES = SPEED * SECONDS;
const ALT = 60; // FLY_ALTITUDE_M
const DEM_LIMIT = 3800; // keep the whole route inside the baked window with margin
const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const HM = await s.ssrLoadModule('/src/world/height/createField.ts');
const WV = await s.ssrLoadModule('/src/config/water.ts');
const DM = await s.ssrLoadModule('/src/world/dem/demMap.ts');
const FM = await s.ssrLoadModule('/src/world/materials/fields.ts');
const SM = await s.ssrLoadModule('/src/world/materials/splat.ts');
const MT = await s.ssrLoadModule('/src/config/materials.ts');
const GS = await s.ssrLoadModule('/src/world/scatter/grass.ts');
const GC = await s.ssrLoadModule('/src/config/grass.ts');
await s.close();

const sea = WV.WATER_V1.seaLevelM;
const file = fs.readFileSync('public/dem/isafjordur.bin');
const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const field = HM.createHeightField(SEED, DM.decodeDem(bytes));
const h = (x, z) => field.heightAt(x, z);

const STEP = 8; // 200 samples per 1.6 km route
const N = Math.round(METRES / STEP);

function arc(x0, z0, h0, omega) {
  const r = omega === 0 ? 0 : SPEED / omega;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * SECONDS;
    const yaw = h0 + omega * t;
    const x = omega === 0 ? x0 - Math.sin(h0) * SPEED * t : x0 + r * (Math.cos(h0 + omega * t) - Math.cos(h0));
    const z = omega === 0 ? z0 - Math.cos(h0) * SPEED * t : z0 - r * (Math.sin(h0 + omega * t) - Math.sin(h0));
    pts.push([x, z, h(x, z), yaw]);
  }
  return pts;
}

function score(pts) {
  let water = 0;
  let minH = Infinity;
  let maxH = -Infinity;
  let cross = false;
  let inside = true;
  let prevAbove = null;
  let camMin = Infinity; // clearance check: the camera flies max(h, sea) + ALT
  for (const [x, z, hv] of pts) {
    if (Math.abs(x) > DEM_LIMIT || Math.abs(z) > DEM_LIMIT) inside = false;
    const above = hv > sea;
    if (prevAbove !== null && above !== prevAbove) cross = true;
    prevAbove = above;
    if (!above) water++;
    minH = Math.min(minH, hv);
    maxH = Math.max(maxH, hv);
    camMin = Math.min(camMin, Math.max(hv, sea) + ALT);
  }
  const share = water / pts.length;
  const relief = maxH - Math.max(minH, sea);
  // SEA -> WET -> DRY band transitions: a route that crosses the shore once and
  // then leaves it is a drive-by; one that keeps working the wet line is the
  // Death-Stranding coast flight the user actually reviews.
  let bands = 0;
  let prevBand = -1;
  for (const [, , hv] of pts) {
    const band = hv <= sea ? 0 : hv <= sea + 6 ? 1 : 2;
    if (prevBand >= 0 && band !== prevBand) bands++;
    prevBand = band;
  }
  // A route that never leaves the air above the sea is cheap; one that never
  // touches land never pays for the scatter. Both are useless as a player frame.
  const waterFit = share >= 0.25 && share <= 0.6 ? 1 : 0;
  return { share, relief, cross, inside, waterFit, bands, minH, maxH, camMin, end: pts[N] };
}

/** The highest ground within SIDE_M of the path: the skyline the LOD is measured
 * on. A coast-hugging route has a low floor and a high wall beside it, which is
 * the frame we want; sampling it cheaply (every 16th point, both sides) is what
 * separates that from a route stuck in a flat basin. */
const SIDE_M = 600;
function sideMax(pts) {
  let top = -Infinity;
  for (let i = 0; i < pts.length; i += 16) {
    const [x, z, , yaw] = pts[i];
    // perpendicular to the heading: forward = (-sin y, -cos y) -> right = (-cos y, sin y)
    const rx = -Math.cos(yaw);
    const rz = Math.sin(yaw);
    for (const s of [-1, 1]) top = Math.max(top, h(x + rx * SIDE_M * s, z + rz * SIDE_M * s));
  }
  return top;
}

/** The shortlist from the scan, for the content check. */
const CANDIDATES = [
  { name: 'A straight', x0: -3000, z0: -1200, h0: 3.927, omega: 0 },
  { name: 'B turning', x0: -3000, z0: -1200, h0: 4.451, omega: -0.05 },
  { name: 'C bay mouth', x0: -3400, z0: -800, h0: 3.665, omega: 0.05 }
];

if (process.env.PROFILE) {
  const fields = new FM.MaterialFields(SEED, field);
  const kind = GC.GRASS_V1.grass;
  const ids = MT.MATERIALS_V1.map((m) => m.id);
  for (const c of CANDIDATES) {
    const pts = arc(c.x0, c.z0, c.h0, c.omega);
    console.log(`\n${c.name}: start (${c.x0}, ${c.z0}) yaw ${c.h0} omega ${c.omega}`);
    for (let i = 0; i < pts.length; i += Math.round(100 / STEP)) {
      const [x, z, hv, yaw] = pts[i];
      const q = SM.queryAt(field, fields, x, z);
      const w = SM.splatWeights(q);
      const top = w.reduce((a, b) => (b.weight > a.weight ? b : a), w[0]);
      const d = GS.densityAtQuery(q, w, kind);
      console.log(
        `  d=${String(i * STEP).padStart(4)} (${x.toFixed(0)},${z.toFixed(0)}) yaw ${yaw.toFixed(2)} ` +
          `y=${hv.toFixed(0)} slope=${q.slopeDeg.toFixed(0)} forest=${q.forest.toFixed(2)} ` +
          `${ids[top.layer]}=${top.weight.toFixed(2)} grass=${d.toFixed(2)}${hv <= sea ? ' SEA' : ''}`
      );
    }
  }
  process.exit(0);
}

const LOW = Boolean(process.env.LOWFLOOR);
const results = [];
const X0 = LOW ? -5000 : -4600;
const X1 = LOW ? -1500 : -3000;
const Z0 = LOW ? -2000 : -1400;
const Z1 = LOW ? 2000 : 200;
const STEPXY = LOW ? 300 : 200;
for (let x0 = X0; x0 <= X1; x0 += STEPXY) {
  for (let z0 = Z0; z0 <= Z1; z0 += STEPXY) {
    for (let k = 0; k < 24; k++) {
      const h0 = (k * Math.PI) / 12;
      for (const omega of LOW ? [0, 0.03, -0.03] : [0, 0.05, -0.05]) {
        const pts = arc(x0, z0, h0, omega);
        const sc = score(pts);
        if (!sc.inside || !sc.cross) continue;
        if (LOW) {
          // The floor stays near sea level for the whole 1.6 km (so the flight
          // reads as a coast run, not a mountain climb), and it still works the
          // wet line at least three times.
          if (sc.maxH > 55 || sc.share < 0.2 || sc.share > 0.55 || sc.bands < 3) continue;
          const side = sideMax(pts);
          if (side < 200) continue; // no skyline beside the route
          results.push({ x0, z0, h0: +h0.toFixed(3), omega, ...sc, side, rank: side + 120 * sc.bands });
          continue;
        }
        if (!sc.waterFit || sc.relief < 120) continue;
        // Prefer: relief, then a water share near the middle of the band, then a
        // route that ends over land (so the last frames are the expensive ones).
        const endLand = sc.end[2] > sea ? 1 : 0;
        const mid = 1 - Math.abs(sc.share - 0.42) / 0.18;
        results.push({ x0, z0, h0: +h0.toFixed(3), omega, ...sc, side: 0, endLand, rank: sc.relief * (0.5 + 0.5 * mid) + 60 * endLand });
      }
    }
  }
}

results.sort((a, b) => b.rank - a.rank);
console.log(`candidates: ${results.length}`);
for (const r of results.slice(0, 12)) {
  console.log(
    `start (${r.x0}, ${r.z0}) yaw ${r.h0} omega ${r.omega} | water ${(r.share * 100).toFixed(0)}% ` +
      `bands ${r.bands} side ${r.side.toFixed(0)} relief ${r.relief.toFixed(0)} m h ${r.minH.toFixed(0)}..${r.maxH.toFixed(0)} ` +
      `end (${r.end[0].toFixed(0)}, ${r.end[1].toFixed(0)}) h ${r.end[2].toFixed(0)} rank ${r.rank.toFixed(0)}`
  );
}
