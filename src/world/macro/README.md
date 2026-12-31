# src/world/macro

The coarse height grid the geology pipeline works on. Pure data: no three.js, no
DOM, runs in Node (vitest) and in module workers.

| File | Role |
|---|---|
| `macroMap.ts` | `buildMacroField(seed, n, worldSizeM, onProgress?)` bakes `HeightV1.macroAt` onto a `n×n` Float32 grid at texel centres; `sampleMacro` is a separable 4×4 uniform Catmull-Rom over that lattice; `macroGradient` writes dh/dx, dh/dz |

Layout: `heights[j*n + i]`, metres above sea level, at world
`x = −worldSizeM/2 + (i + 0.5)·cell`, `z` likewise, `cell = worldSizeM/n`
(1024² over 16 384 m → 16 m). See `docs/ARCHITECTURE.md` "Macro field layout".

Invariants: the stored value equals `Math.fround(HeightV1.macroAt(centre))` —
the macro map and `H` agree about every coast and range, because they are the
same arithmetic minus the 160 m detail octave; deterministic per seed; range
`[seaFloorM, plainsMaxM + mountainMaxM]`; `sampleMacro` is exact at a texel
centre and C1 everywhere (no crease along cell lines for a mesh to show).

Tests (`macroMap.test.ts`): exactness vs the height model, determinism (and seed
decorrelation), tuned range plus "this window has both land and sea", lattice
pass-through, C1 across a cell line, reconstruction error (RMS < 1.5 m; the only
samples over 25 m are crests narrower than the lattice), gradient vs finite
difference, border hold, and the P2.1 acceptance bound — 1024² in under 3 s
(measured ~0.42 s in Node).

Not here yet (later P2 tasks): erosion (`erosion.ts`, P2.2), the IndexedDB cache
(P2.3), flow/rivers/lakes (P2.4), and the height v2 composition that reads this
field back (P2.5).
