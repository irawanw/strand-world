/* order_probe.mjs - runs on the 3060. Question it answers: in three.js' OPAQUE
 * list, does the grass draw BEFORE the terrain today, and would it have without
 * the renderOrder we set (dad1e7c)? three sorts opaques by (groupOrder,
 * renderOrder, material.id, z); the internal render list is private, so we
 * rebuild the same list from the scene graph and sort it twice - once with the
 * live renderOrder, once with renderOrder forced to 0 (the fcdbc6c state).
 * Prints the head of each order and the draw-index span of the ground vs the
 * blade meshes. Read-only: no state change, no pixels.
 * Usage: node order_probe.mjs [--pose ref01] [--query '&...']
 * The JSON is the LAST stdout line; runStrandProbe always closes Chrome. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, runStrandProbe } from './lib/harness.mjs';
import { waitForConverged } from './lib/page.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv.slice(2);
const QUERY = flag(argv, '--query', '');
const VP = { width: 1920, height: 1080, deviceScaleFactor: 1 };

const NAMED = {
  ref01: { x: -1861.5, z: -4315.0, y: 63.5, yaw: 1.34, pitch: -0.1, timeOfDay: 8.4 / 24 },
  user_g5: { x: -2037.9, z: -4049.2, y: 94.8, yaw: 2.0475, pitch: -0.055, timeOfDay: 8.4 / 24 },
  high: { x: -2000, z: -4400, y: 207, yaw: 1.1425, pitch: -0.74, timeOfDay: 8.4 / 24 }
};

/** `ref01` or `cam:x,z,y,yaw,pitch,tHours` -> a setPose object. */
function resolvePose(spec) {
  if (NAMED[spec]) return NAMED[spec];
  if (!spec.startsWith('cam:')) throw new Error(`unknown pose '${spec}'`);
  const p = spec.slice(4).split(',').map(Number);
  return { x: p[0], z: p[1], ...(p[2] !== 0 ? { y: p[2] } : {}), yaw: p[3], pitch: p[4], timeOfDay: p[5] / 24 };
}
const POSE = resolvePose(flag(argv, '--pose', 'ref01'));

const SORT = `(() => {
  const A = window.__APP, R = A.renderer;
  A.scene.updateMatrixWorld(true);
  A.camera.updateMatrixWorld(true);
  const items = [];
  A.scene.traverseVisible((o) => {
    if (!(o.isMesh || o.isInstancedMesh || o.isPoints || o.isLine)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m || m.visible === false) continue;
      // view-space z without a THREE import: world position from matrixWorld,
      // then the camera's worldInverse by hand (column-major elements).
      const w = o.matrixWorld.elements, vi = A.camera.matrixWorldInverse.elements;
      const z = -(vi[2] * w[12] + vi[6] * w[13] + vi[10] * w[14] + vi[14]);
      items.push({ name: o.name || m.name || o.type, ro: o.renderOrder, go: 0,
                   mid: m.id, trans: !!m.transparent, z: +z.toFixed(1) });
    }
  });
  // three's painterSortStable, exactly (groupOrder, renderOrder, material.id, z)
  const cmp = (a, b) => a.go - b.go || a.ro - b.ro || a.mid - b.mid || a.z - b.z;
  const live = items.filter((i) => !i.trans).slice().sort(cmp);
  const zero = items.filter((i) => !i.trans).slice().map((i) => ({ ...i, ro: 0 })).sort(cmp);
  const span = (list) => {
    const idx = (re) => {
      const a = list.map((i, k) => [i, k]).filter(([i]) => re.test(i.name));
      return a.length ? a[0][1] + '..' + a.at(-1)[1] + ' (' + a.length + ', first ' + a[0][0].name + ' ro' + a[0][0].ro + ')' : 'none';
    };
    return { ground: idx(/terrain|patch|chunk|cdlod/i), blades: idx(/grass_|turf_|tuft_|sward|lattice/i) };
  };
  return { sortObjects: R.sortObjects, opaque: live.length,
           headLive: live.slice(0, 12).map((i) => i.name + ' ro' + i.ro + ' mid' + i.mid),
           headZero: zero.slice(0, 12).map((i) => i.name + ' ro' + i.ro + ' mid' + i.mid),
           spanLive: span(live), spanZero: span(zero) };
})()`;

const res = await runStrandProbe({ root: ROOT, seed: 7, query: QUERY, viewport: VP }, async ({ page }) => {
  await waitForConverged(page);
  await page.evaluate(`window.__STRAND.setPose(${JSON.stringify(POSE)})`);
  await waitForConverged(page);
  await page.evaluate('new Promise(r => { let n = 0; const t = () => (++n > 150 ? r() : requestAnimationFrame(t)); t(); })');
  return page.evaluate(SORT);
});

console.log(JSON.stringify({ pose: POSE, ...res }));
