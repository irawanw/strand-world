/* probe.mjs - scratch probe of the INSTALLED threejs-tree-gen package (the exact
 * path the pt worker bundles): English Oak at STRAND's medium height (12 m),
 * createMeshLOD factors 0.25 / 0.10, generateMaps sizes, geometry attributes.
 * Run from the strand root: node --no-deprecation tools/pt/probe.mjs */
const { createTree, rules, createMeshLOD, generateMaps } = await import('threejs-tree-gen');
const t0 = performance.now();
const tree = createTree(rules({ species: 'English Oak', seed: 334, height: 12, detail: 'balanced' }));
const ms = performance.now() - t0;
const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
console.log('build ms', ms.toFixed(0), 'children',
  tree.children.map((c) => c.geometry.attributes.position.count + ' tris ' + tris(c.geometry)));
console.log('attrs wood', Object.keys(tree.children[0].geometry.attributes).join(','));
console.log('attrs leaf', Object.keys(tree.children[1].geometry.attributes).join(','));
console.log('bounds y', tree.bounds.min.y.toFixed(2), tree.bounds.max.y.toFixed(2));
for (const f of [0.25, 0.1]) {
  const t1 = performance.now();
  const lod = createMeshLOD(tree, f);
  console.log('factor', f, 'ms', (performance.now() - t1).toFixed(0), 'tris',
    lod.children.map((c) => tris(c.geometry)).join('+'), 'stats', JSON.stringify(lod.stats));
}
const t2 = performance.now();
const bark = generateMaps(tree.recipe, 'bark'), leaf = generateMaps(tree.recipe, 'leaf');
console.log('maps ms', (performance.now() - t2).toFixed(0), 'bark', bark.albedo.image.width,
  'leaf', leaf.albedo.image.width, Object.keys(bark).join(','), Object.keys(leaf).join(','));
