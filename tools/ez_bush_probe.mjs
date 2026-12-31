/* ez_bush_probe.mjs - one-shot measurement for the TE1 shrub path: grow the three
 * shipped ez-tree v2 bush presets headless and print their raw bounding boxes, so
 * the per-preset `EZ_BUSH_SCALE` in config/ezTreeKinds.ts is a measured number and
 * not a guess (the brief: shrubs 0.9-2.0 m; the v1 note "a preset that bakes at 3 m
 * makes every instance a small tree").
 * Usage: node tools/ez_bush_probe.mjs   (from the repo root; no browser, no GPU) */
import * as THREE from 'three';
import { Tree } from '../vendor/ez-tree/ez-tree.es.js';

for (const name of ['Bush 1', 'Bush 2', 'Bush 3']) {
  const t = new Tree();
  t.loadPreset(name);
  const g = t.createGeometry({});
  const bb = new THREE.Box3().setFromBufferAttribute(g.branches.getAttribute('position'));
  const lb = new THREE.Box3().setFromBufferAttribute(g.leaves.getAttribute('position'));
  bb.union(lb);
  const h = bb.max.y - bb.min.y;
  const across = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z);
  const tris = ((g.branches.index?.count ?? 0) + (g.leaves.index?.count ?? 0)) / 3;
  console.log(`${name}\th=${h.toFixed(2)}m\tacross=${across.toFixed(2)}m\ttris=${tris}\t` +
    `leaves=${g.leaves.getAttribute('position').count / 4}\tscaleTo1.4m=${(1.4 / h).toFixed(3)}`);
}

/* Detail sweep: the shrub has ONE mesh LOD out to lodM = 60 m, so the per-instance
 * triangle count is paid at every distance. Print what createGeometry(detail)
 * costs, so the loader's shrub detail is measured (EZ_BUSH_DETAIL). */
const LEVELS = {
  full: {},
  mid: { sectionStride: 2, segmentFactor: 0.6, leafStride: 2, leafScale: 1 },
  low: { sectionStride: 3, segmentFactor: 0.45, leafStride: 3, leafScale: 1.3 }
};
for (const name of ['Bush 1', 'Bush 2', 'Bush 3']) {
  const t = new Tree();
  t.loadPreset(name);
  for (const [k, d] of Object.entries(LEVELS)) {
    const g = t.createGeometry(d);
    const tris = ((g.branches.index?.count ?? 0) + (g.leaves.index?.count ?? 0)) / 3;
    const lb = new THREE.Box3().setFromBufferAttribute(g.leaves.getAttribute('position'));
    console.log(`detail ${name}\t${k}\ttris=${tris}\tleafH=${(lb.max.y - lb.min.y).toFixed(1)}`);
  }
}
