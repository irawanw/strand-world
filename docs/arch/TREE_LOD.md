# TREE_LOD - the oak's four levels (L1 of the approved design)

## Why

A tree that draws every leaf at 500 m is wasted GPU, but a switch that drops whole levels is
a pop. The two rules that constrain every level are: no flat cards or billboards, and the
silhouette must be the same shape at every level (R1). A level drops only detail smaller than
one pixel, and every change is a slow geometry fade, not a frame swap.

## The pixel rule (`src/lod/pixelRule.ts`)

At distance d a pixel is `p(d) = 2·d·tan(fov/2)/screenH` metres. A detail of size s is invisible
past `d = s/p(d)`. The row `OAK_PIXEL_RULE` holds the detail sizes in metres:
lobe 0.01, blade 0.10, shoot cluster 0.40, clump 2.0. At 1080p/60° the first three bands end
near 9 m, 93 m and 373 m; a 4K screen doubles every distance and a narrow fov pushes them out.
Code never contains a tuned switch distance.

A band spans the distances where the detail shrinks from 1.5 px to 1 px: `start = s/(1.5k)`,
`end = s/k` with `k = 2·tan(fov/2)/screenH`. `edgeWindow` adds ±10 % hysteresis.

## The decider (`src/lod/decider.ts`)

`advanceLod(state, distance, dt, bands, hysteresis, fadeS)` returns the level weights. A change
starts a smoothstep cross-fade whose duration is `fadeS` (clamped to ≥ 1.5 s, default 2.0 s).
Both levels are drawn for the whole fade; `lodWeights` returns four numbers summing to one.
`fadeDelay(seed, id)` is a stable per-element hash that staggers a level's elements across the
fade so only a few change in any frame. A camera that stops mid-fade still finishes it; the
hysteresis window stops chatter on a band edge. Tests in `src/lod/lod.test.ts` pin the band
values, the 2 s duration, the continuity of the weights and the stagger.

## Lab wiring

`?lod=0..3` pins a level for inspection; `auto` is the default. The decider's level and weights
are published in `window.__LAB.info().lodDecider`. Views `far30`, `far90`, `far200`, `far500`,
`far1000` are fixed cameras at the band edges for the no-pop walk/fly path.

## What is not here yet

LOD2 shoot-cluster meshes and LOD3 clump shells (L2/L3), wood ring index levels and the
measured frame-diff gate (L4), and the 500-tree forest test (L5). Until L2 the decider's
weights are reported but not drawn: the existing leaf-tier cross-fade still renders the tree.
