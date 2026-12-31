# src/app

Composition root. `App.ts` builds renderer/scene/camera, constructs the
systems list from `systems.ts`, drives `core/loop`, and exposes
`window.__STRAND` for the shot harness (`ready`, `setPose`, `info`, `stepTo`).
`stepTo(n)` advances the simulation synchronously by fixed steps so a scripted
walk can be captured at an exact step while the LOD stream converges there.

Boot step 0 (T1-DEM): `main.ts` awaits `loadDem.ts`, which fetches and decodes the
real elevation window (`public/dem/<window>.bin`, same-origin) before `App` exists,
because every worker pool takes the window when it is built and a worker cannot be
handed it after its first task. A missing or corrupt file is one warning plus the
procedural world; `App.dem` and `params.dem` say which ground a frame drew.

Boot order (P2.1b): the constructor attaches `loading.ts` — the static `#loader`
overlay that `index.html` paints before the bundle parses — and starts the
macro-map bake in its own worker (`workers/macroPool`). `ready` waits for the
first rendered frame, every system's optional `ready`, and that bake, so a shot
never sees a half-streamed world. Row-band progress reaches the overlay through
the bus `progress` event; `finish()` removes the overlay synchronously before
`ready` resolves.

Nothing else under `world/` is imported from here — App wires systems. The single
exception is the `DemSource` type and `describeDem()`, which turn the window into
the one status line the debug panel, `info()` and the shot log print.
`main.ts` (one level up) is the only entry point and stays thin.
