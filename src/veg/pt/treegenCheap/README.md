# treegenCheap

PT.15 CP1: TreeGen's own `plants/surfaces.js` and `plants/flowers.js` (from
threejs-tree-gen 2.6.1, MIT, Copyright (c) 2026 SamG-Coder and contributors;
licence text in `node_modules/threejs-tree-gen/LICENSE`) copied here with the
primitive resolutions behind one knob, `setCheap(level)`:

- level 0: the original resolutions (untouched behaviour)
- level 1: L0 cheap - half the tube ring, bead 4x2, blade rows<=4 / 2 cols,
  stem 5 segments, 35% of the florets (survivors grown)
- level 2: L1 cheaper - bead 3x1, blade 2 rows / 1 col, stem 3 segments,
  15% of the florets

`vite.config.ts` redirects TreeGen's own `./surfaces.js` / `./flowers.js`
imports (including from `src/grow.js`) to these copies, in the page build and
in `worker.plugins`, so the pt worker and the package share ONE module
instance: the worker calls `setCheap` right before each `createTree` grow.
No other file in this folder is code; the tests are `surfaces.test.ts`.
