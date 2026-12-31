/* oak.mjs - scratch: tri counts + build time of ProcThreeTree English Oak per
 * detail level and its game LOD plan (Node, no GPU). The planner's verified
 * harness (playbook_PT_proctree facts); run from the clone dir:
 *   cd ~/voxel_3js/ProcThreeTree && node --no-deprecation --import <abs>/reg.mjs <abs>/oak.mjs
 * Imports the clone sources directly (P below), not the installed package. */
const P = '/home/user/voxel_3js/ProcThreeTree/src/';
const { createTree, rules } = await import(P + 'tree.js').then(async (t) => ({ ...t, ...(await import(P + 'rules.js')) }));
const { planTreeLODs } = await import(P + 'lod.js');
for (const detail of ['balanced', 'closeup']) {
  try {
    const t0 = performance.now();
    const tree = createTree(rules({ species: 'English Oak', seed: 334, height: 20, detail, resolution: 128 }));
    const ms = performance.now() - t0;
    const tris = tree.children.map((c) => (c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3);
    const h = tree.bounds.max.y - tree.bounds.min.y;
    const plan = planTreeLODs(tree, { profile: 'game', count: 3, system: 'depth' });
    console.log(detail, 'h', h.toFixed(1), 'wood', tris[0], 'leaf', tris[1], 'ms', ms.toFixed(0),
      'game LODs', plan.levels.map((l) => l.triangles).join('/'), 'below%', plan.thresholds.join('/'));
  } catch (e) { console.log(detail, 'ERR', String(e).slice(0, 200)); }
}
