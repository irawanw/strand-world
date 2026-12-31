/* lab_cams.mjs - write the flower-lab camera lists (docs/G10_FLOWERS.md) from
 * the REAL plant geometry and the REAL ground, not from hand-typed numbers.
 * Purpose: the review needs one flower head at least 350 raw pixels wide at
 * 75 deg down (reference/fab_mountain_meadow_06.jpg). The shipped camera is
 * 70 deg VERTICAL with a 0.3 m near plane (src/app/App.ts), so a 5.5 cm head is
 * 6 % of a 1920 plate even at the closest legal stand. `?labFov=<deg>` is a
 * lab-only telephoto (honoured only with `?flowerLab=1`, so a normal boot and
 * every golden plate keep 70).
 * Two things the first pass got wrong, and the rules they became:
 *   - FOV is solved from the head, not typed: 2 tan(fov/2) * aspect * d = head
 *     / HEAD_SHARE. (An earlier version put HEAD_SHARE in the numerator and
 *     printed 6.3 deg for what should have been 9.1.)
 *   - the stand must look DOWN the head, not ACROSS the sward. At 45 deg down
 *     the eye is ~1 m over the turf, i.e. only ~0.5 m over the sward top, and
 *     an 8 deg telephoto frames 19 cm at the target: every blade in the last
 *     metre of the sight line lands on the head and the plate is a wall of
 *     grass (lab_probe 11-06, the yarrow crop). At 75 deg down the sight line
 *     reaches the head from above, the near cone around it is empty (the
 *     singles row is 0.84 m apart, wider than the 0.37 m horizontal stand),
 *     and the background behind the head is the turf, not a blade wall.
 * The tool derives the plant's world seat from config/flowerLab.ts and the same
 * cell origin the bake uses (src/render/veg/forbCells.ts: x0 = (cx+0.5)*cellM),
 * and the ground from the height field the player uses (tools/demField.mjs).
 * yaw 0 faces -Z (north; src/app/App.ts forward = (-sin yaw, -cos yaw)), so the
 * camera stands SOUTH of the specimen at plantZ + off and looks north.
 * Two files, because labFov is a page setting and the context plates want 70:
 *   tools/lab_cams.json          the three crops      -> shoot with &labFov=<FOV>
 *   tools/lab_cams_context.json  lab_top, lab_eye     -> shoot with no labFov
 * Usage: node tools/lab_cams.mjs
 * Output: both JSONs + a table of what each crop looks at (stemH, headD, px, FOV).
 * Invariants: seed 7; +z is south (config/flowerLab.ts); a lab row's world seat
 *   is (x0 + xM, z0 + zM), verified against __STRAND.info().forb.nearest.
 * How to change safely: STAND and HEAD_SHARE are the review contract - recompute
 *   FOV here (never by hand) if the camera's fov or near plane changes. */
import { loadField } from './demField.mjs';
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';

const ASPECT = 1920 / 810; // the plate the reviewer looks at
const HEAD_SHARE = 0.2; // share of the frame WIDTH one head fills (384 px at 1920)
const STAND = 1.4; // line-of-sight metres; at 75 deg the eye is 1.35 m over the head
const PITCH = (-75 * Math.PI) / 180; // 75 deg down: see the rule above
const f3 = (v) => v.toFixed(3);

/** Vertical fov that makes `head` metres fill HEAD_SHARE of the width at d. */
const fovFor = (head, d) =>
  (2 * Math.atan(head / (HEAD_SHARE * 2 * ASPECT * d)) * 180) / Math.PI;

const { field } = await loadField(7);
const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const fl = await s.ssrLoadModule('/src/config/flowerLab.ts');
const forbs = await s.ssrLoadModule('/src/config/forbs.ts');
await s.close();
const lab = fl.flowerLabCell();
const cellM = forbs.FORBS_V1.window.cellM; // the bake's own cell size
const x0 = (lab.cx + 0.5) * cellM;
const z0 = (lab.cz + 0.5) * cellM;
const plants = fl.flowerLabPlants(7);
const name = ['dandelion', 'daisy', 'yarrow'];

/* One telephoto per crop: labFov is a page setting, so a run carries one fov
 * and every head is framed at HEAD_SHARE of the plate width. Each species
 * therefore gets its own cams file + fov, printed at the end. */
const crops = [];
const rows = [];
for (let sp = 0; sp < 3; sp++) {
  const p = plants.find((q) => q.species === sp && Math.abs(q.z + 0.62) < 1e-6);
  const px = x0 + p.x;
  const pz = z0 + p.z; // the seat forbSystem fills into iXZ
  const headY = field.heightAt(px, pz) + p.stemH;
  const off = STAND * Math.cos(-PITCH); // horizontal stand-off, south
  const camY = headY + STAND * Math.sin(-PITCH); // head on the optical axis
  const cz = pz + off;
  const fov = fovFor(p.headD, STAND);
  const cam = { name: `lab_${name[sp]}`, cam: `${f3(px)},${f3(cz)},${f3(camY)},0.0000,${PITCH.toFixed(4)},8.40` };
  crops.push(cam);
  const file = `tools/lab_cams_${name[sp]}.json`;
  writeFileSync(file, JSON.stringify([cam], null, 1) + '\n');
  const px1080 =
    (p.headD / (2 * Math.tan((fov / 2) * (Math.PI / 180)) * ASPECT * STAND)) * 1920;
  rows.push(
    `lab_${name[sp]}: seat (${f3(px)},${f3(pz)}) stemH ${p.stemH.toFixed(3)} headY ${f3(headY)} ` +
      `headD ${p.headD.toFixed(4)} m eye ${f3(camY)} fov ${fov.toFixed(1)} -> ${px1080.toFixed(0)} px  ` +
      `[--cams ${file} --query '&flowerLab=1&res=1&labFov=${fov.toFixed(1)}']`
  );
}
// context plates at the shipped 70 deg: the formation from above-behind-south,
// and a crouch at 0.7 m (the sward is ~0.5 m, so the old 0.28 sat inside it)
const ctx = [];
const tx = x0 + 1.2;
const tz = z0 + 2.2;
ctx.push({
  name: 'lab_top',
  cam: `${f3(tx)},${f3(tz)},${f3(field.heightAt(tx, tz) + 1.6)},0.5000,-0.4000,8.40`
});
const ex = x0;
const ez = z0 + 2.4;
ctx.push({
  name: 'lab_eye',
  cam: `${f3(ex)},${f3(ez)},${f3(field.heightAt(ex, ez) + 0.7)},0.0000,-0.3000,8.40`
});
writeFileSync('tools/lab_cams.json', JSON.stringify(crops, null, 1) + '\n');
writeFileSync('tools/lab_cams_context.json', JSON.stringify(ctx, null, 1) + '\n');
console.log(rows.join('\n'));
console.log('context -> tools/lab_cams_context.json (shoot with &flowerLab=1&res=1)');
