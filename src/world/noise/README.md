# src/world/noise

Seeded procedural noise primitives. Pure data, no three.js, runs in Node and
module workers. Everything derives its permutation table from `core/rng`, so a
single integer seed fully determines a field.

| File | Role |
|---|---|
| `simplex.ts` | `Simplex2`/`Simplex3`: seeded simplex noise; `value()` in [-1,1], `valueGrad(x,…,out)` returns the value and writes analytic partials into `out` |
| `fields.ts` | compositions over `Simplex2`: `fbm2` ([-1,1]), `ridged2` ([0,1]), `warp2` (bounded domain warp into a caller-owned `out`) |

Invariants: `valueGrad`'s return equals `value()`; gradients are analytic and
validated against central finite differences in `noise.test.ts`; output ranges
above are hard bounds (scale constants 70/76 keep the dense-swept kernel peaks
within [-1,1] — raising them breaks the range guarantee).

Tests (`noise.test.ts`): range, determinism per seed, seed decorrelation,
derivative-vs-finite-difference, `fbm2`/`ridged2`/`warp2` bounds, and a
> 5 M samples/s speed smoke in Node. Changing a mixer constant re-sculpts
every existing seed — bump `world/version.ts` (when it lands) if that happens.
