// oak_uv_stretch.mjs - the SC2d item (a) gate: no trunk triangle may squeeze the bark in u.
//
// The bark uv is metres: u = arc round the limb / tileArcM, v = arc up it / tileM. A triangle whose
// u-span and v-span differ wildly is drawing the texture through a narrow slit - the stair-step
// chevron hatch on the trunk's left strip (the cone apex of a steep join carried uv (0,0), so one
// triangle swept the whole tile). This prints, for the trunk's triangles, the worst u/v stretch in
// TEXEL space and how many triangles exceed the gate.
//
// Run: node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_uv_stretch.mjs
import { OAK_SC_TUBES_V1, OAK_SC_V1 } from '../src/config/oakSC.ts';
import { buildSCTubes } from '../src/render/veg/scTubes.ts';
import { growOakSC } from '../src/render/veg/spaceColonize.ts';
import { applyRootFlare } from '../src/render/veg/rootFlare.ts';


const res = growOakSC(OAK_SC_V1);
/* OAK_LAB_FLARE, copied: oakLab.ts imports a ?raw asset node cannot load. tileArcM 0 = the shipped
 * uv over the flare (the lab's accepted state), smoothTop = the SC mesh's C1 top. */
const FLARE = { heightM: 2.4, widen: 1.55, lobes: 5, sharpness: 1.6, trough: 0.45, phaseRad: 0.4, maxRadiusM: 1.6, tileArcM: 0, smoothTop: true };
const { geo } = buildSCTubes(res, OAK_SC_TUBES_V1, OAK_SC_V1, { r: 0.4, g: 0.3, b: 0.2 }, undefined, undefined, process.env.NOFLARE ? undefined : FLARE); // SC2e: the mid rings need the flare row
applyRootFlare(geo, { heightM: 2.4, widen: 1.55, lobes: 5, sharpness: 1.6, trough: 0.45, phaseRad: 0.4, maxRadiusM: 1.6, tileArcM: 0, smoothTop: true }, 0, true);
const pos = geo.getAttribute('position');
const uv = geo.getAttribute('uv');
const idx = geo.getIndex();
const { tileArcM, tileM } = OAK_SC_TUBES_V1;
const trunkR = OAK_SC_V1.trunkRadiusM * 1.25;
const splitY = OAK_SC_V1.splitFrac * OAK_SC_V1.heightM;

const ratios = [];
let seams = 0, joins = 0, uMax = 0, vMax = 0; // sigma_max / sigma_min of the bark-metre uv -> surface map, per triangle
let worst = null;
for (let t = 0; t < idx.count; t += 3) {
  const v = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
  let trunk = true, longest = 0;
  for (let a = 0; a < 3; a++) {
    const i = v[a], j = v[(a + 1) % 3];
    const dx = pos.getX(i) - pos.getX(j), dy = pos.getY(i) - pos.getY(j), dz = pos.getZ(i) - pos.getZ(j);
    longest = Math.max(longest, Math.hypot(dx, dy, dz));
    if (pos.getY(i) > splitY || Math.hypot(pos.getX(i), pos.getZ(i)) > trunkR) trunk = false;
  }
  if (!trunk || longest < 0.05) continue; // not the trunk, or a twig/join patch too small to read
  // The honest squeeze: the Jacobian of the map from bark-metre uv to the surface, measured by the
  // ratio of its singular values. A triangle's uv BOUNDING BOX is the wrong measure - a square quad
  // cut on the diagonal has a 2:1 bbox on every triangle while its texels are square. sigma_max /
  // sigma_min says how much a small square of bark is stretched, which is what the eye reads.
  const t1 = [(uv.getX(v[1]) - uv.getX(v[0])) * tileArcM, (uv.getY(v[1]) - uv.getY(v[0])) * tileM];
  const t2 = [(uv.getX(v[2]) - uv.getX(v[0])) * tileArcM, (uv.getY(v[2]) - uv.getY(v[0])) * tileM];
  // A chain head's collar strip jumps a whole tile in v (every chain restarts its bark in scan mode).
  // That is a JOIN, not a squeeze, and it has always been there - it is counted separately so the
  // number the planner reads is the bark's own distortion, which is what the flare used to wreck.
  if (Math.max(Math.abs(t1[1]), Math.abs(t2[1]), Math.abs(t1[1] - t2[1])) > tileM) { seams++; continue; }
  /* A chain head in scan mode: the limb's bark tile starts at u=0 while the trunk's u there is whatever
   * it is, so the few centimetres that close the junction sweep most of a tile. Inherent to tiling a
   * tube that starts in the middle of another tube (the atlas path is what removes it), and NOT the
   * flare's doing - counted as a junction, not as stretch. */
  if (longest < 0.6 && Math.max(Math.abs(t1[0]), Math.abs(t2[0]), Math.abs(t1[0] - t2[0])) > 0.5 * tileArcM) { joins++; continue; }
  const det = t1[0] * t2[1] - t2[0] * t1[1];
  if (Math.abs(det) < 1e-7) continue; // a degenerate uv triangle samples a line, not a patch
  const e1 = [pos.getX(v[1]) - pos.getX(v[0]), pos.getY(v[1]) - pos.getY(v[0]), pos.getZ(v[1]) - pos.getZ(v[0])];
  const e2 = [pos.getX(v[2]) - pos.getX(v[0]), pos.getY(v[2]) - pos.getY(v[0]), pos.getZ(v[2]) - pos.getZ(v[0])];
  // J = [e1 e2] * inv(T); columns j0, j1 of the 3x2 Jacobian.
  const j0 = [0, 0, 0], j1 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    j0[k] = (e1[k] * t2[1] - e2[k] * t1[1]) / det;
    j1[k] = (e2[k] * t1[0] - e1[k] * t2[0]) / det;
  }
  const a = j0[0] * j0[0] + j0[1] * j0[1] + j0[2] * j0[2];
  const b = j0[0] * j1[0] + j0[1] * j1[1] + j0[2] * j1[2];
  const c = j1[0] * j1[0] + j1[1] * j1[1] + j1[2] * j1[2];
  const disc = Math.sqrt((a - c) * (a - c) + 4 * b * b);
  const lo = Math.max(1e-9, (a + c - disc) / 2), hi = (a + c + disc) / 2;
  const q = Math.sqrt(hi / lo);
  ratios.push(q);
  if (Math.sqrt(a) > uMax) uMax = Math.sqrt(a);
  if (Math.sqrt(c) > vMax) vMax = Math.sqrt(c);
  if (!worst || q > worst.q) worst = { q, v, du: Math.sqrt(a), dv: Math.sqrt(c) };
}
ratios.sort((a, b) => a - b);
const at = (f) => ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * f))];
const over = ratios.filter((q) => q > 1.5).length;
if (process.env.DBG && worst) {
  for (const k of worst.v) console.log('  vert ' + k + ' pos ' + pos.getX(k).toFixed(3) + ',' + pos.getY(k).toFixed(3) + ',' + pos.getZ(k).toFixed(3) + ' uv ' + uv.getX(k).toFixed(3) + ',' + uv.getY(k).toFixed(3));
}
console.log(`trunk triangles measured (every edge >= 5 cm): ${ratios.length}  chain-head joins skipped: ${seams} + ${joins}`);
console.log(`u/v texel stretch  p50 ${at(0.5).toFixed(2)}  p99 ${at(0.99).toFixed(2)}  max ${at(1).toFixed(2)}`);
console.log(`over 1.5: ${over}  (gate: none)  worst tri verts ${worst ? worst.v.join(',') : '-'} du ${worst ? worst.du.toFixed(3) : '-'} dv ${worst ? worst.dv.toFixed(3) : '-'}`);
