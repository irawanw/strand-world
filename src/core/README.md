# src/core

Engine-agnostic primitives. No three.js, no DOM assumptions beyond `requestAnimationFrame`.

| File | Role |
|---|---|
| `loop.ts` | rAF driver; fixed 60 Hz simulation steps + interpolated render tick |
| `rng.ts` | hash-based PRNG: `rand(seed, ...ints)`, `rngStream(seed, purpose, x, z)` — the only randomness source in the project |
| `events.ts` | typed event bus (`emit`/`on`), event map declared centrally |
| `config.ts` | URL params: `seed`, `quality`, `pose`, `debug`, `bench`, `res`; defaults + validation |
| `gridRing.ts` | `walkRing`: nearest-first square-grid ring walk shared by the scatter and grass streaming caches (visit order is the contract) |
| `frameBudget.ts` | the frame's shared rebuild budget: progress floor + wall-clock cap, `floorLeft`/`chargeFloor` for the aggregate allowance |
| `perfBudget.testUtil.ts` | `msBudget(ms)`: wall-clock test budgets scaled by `STRAND_TEST_MS_SCALE` (unset = 1), so the suite can run on the shared 3060 box without loosening the local gate |
| `math.ts` | clamp, lerp, smoothstep, remap, angle wrap |

Invariants: everything here is pure/deterministic except `loop` (time source).
Unit tests in `*.test.ts` next to sources; `rng` determinism and distribution
are covered by the P0.4 suite.
