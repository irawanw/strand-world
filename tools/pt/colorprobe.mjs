/* colorprobe.mjs - scratch: what is actually in TreeGen's wood/leaf 'color' attributes?
 * (bare values decide the teal-bark fix: vertex tint vs packed data) */
const { createTree, rules } = await import('threejs-tree-gen');
const tree = createTree(rules({ species: 'English Oak', seed: 334, height: 12, detail: 'balanced' }));
for (const [name, mesh] of [['wood', tree.children[0]], ['leaf', tree.children[1]]]) {
  const c = mesh.geometry.getAttribute('color');
  const a = c.array;
  const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
  const cr = [0, 0, 0]; let nz = 0;
  for (let i = 0; i < a.length; i += c.itemSize) {
    for (let k = 0; k < 3; k++) { const v = a[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; cr[k] += v; }
    if (a[i] !== a[i+1] || a[i] !== a[i+2]) nz++;
  }
  const n = c.count;
  console.log(name, 'itemSize', c.itemSize, 'normalized', c.normalized, 'type', a.constructor.name,
    'min', mn.join(','), 'max', mx.join(','), 'mean', cr.map((s) => (s / n).toFixed(1)).join(','),
    'nonGreyFrac', (nz / n).toFixed(3));
  const j = mesh.geometry.getAttribute(name === 'wood' ? 'joint' : 'wind');
  if (j) console.log(' ', name === 'wood' ? 'joint' : 'wind', 'itemSize', j.itemSize, 'normalized', j.normalized, j.array.constructor.name);
}
