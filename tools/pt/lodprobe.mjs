/* lodprobe.mjs - scratch: which lod.js branch does English Oak take + leaf counts per LOD? */
const { createTree, rules, createMeshLOD } = await import('threejs-tree-gen');
const tree = createTree(rules({ species: 'English Oak', seed: 334, height: 12, detail: 'balanced' }));
const fol = tree.children[1].geometry;
console.log('planes', tree.recipe.planes, 'bladeStride', fol.userData.bladeStride, 'verts', fol.attributes.position.count, 'leaves', tree.stats.leaves);
for (const f of [0.20948, 0.04388]) {
  const lod = createMeshLOD(tree, f);
  const lf = lod.children[1].geometry;
  console.log('factor', f, 'leafVerts', lf.attributes.position.count, 'stats', JSON.stringify(lod.stats));
}
