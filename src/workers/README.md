# src/workers

Native module workers + `pool.ts` (own tiny pool, transferable ArrayBuffers).

| Module | Role |
|---|---|
| `pool.ts` | generic pool: priority queue, request/response ids, cancel by key (`$cancel`), transferables; transport-agnostic (`WorkerLike`) so tests use mocks |
| `demChannel.ts` | the `dem:set` bootstrap message (T1-DEM): `makeDemSet(bytes)` for the main thread, `isDemSet(msg)` for a worker; no id, no reply |
| `terrainJob.ts` | pure chunk computation (height grid + RG8 nx/nz normals via `HeightV1`, plus the grid's exact minY/maxY for the node cull box); abort-checked per 8 rows |
| `terrain.worker.ts` | worker entry: pool wire protocol around `terrainJob` |
| `terrainPool.ts` | browser glue: `createTerrainPool()` wraps a real `Worker` with `WorkerAdapter` |
| `macroJob.ts` | pure macro bake (`buildMacroField`) with row-band progress callbacks; no abort check (one synchronous ~0.4 s pass) |
| `macro.worker.ts` | worker entry for `macro:build`: streams `$progress {rowsDone, n}` every 32 rows, then one response with the height buffer transferred |
| `macroPool.ts` | browser glue: `createMacroPool()` (one worker) and `bakeMacroMap(pool, seed, n?, onProgress)` |
| `fieldJob.ts` | pure moisture/canopy bake (`bakeField`: two `heightAt` calls a texel, RG8 bytes, row progress); `runFieldJob` adds timing |
| `field.worker.ts` | worker entry for `field:bake`: `$progress` every 32 rows, then the RG8 buffer transferred |
| `fieldPool.ts` | browser glue: `createFieldPool()` (one worker) and `bakeFields(pool, seed, onProgress)`; key `field:<seed>` |

Wire protocol (defined by `pool.ts`): main→worker `{id, type, payload}` and
`{id, type: '$cancel'}`; worker→main `{id, ok: true, payload}` /
`{id, ok: false, message}`, plus `{id, type: '$progress', payload}` updates that
precede the response and keep the slot busy. Every id gets exactly one response,
even aborted ones. Message contract also lives in `docs/ARCHITECTURE.md`
("Worker messages"). Workers import only from `src/world` and `src/core` — never
three.js, never DOM.

A pool may also post one BOOTSTRAP message per worker at construction: `dem:set`
(T1-DEM) carries the elevation window, decoded once per worker instead of cloned
into every task. That is why `createTerrainPool(dem?)`, `createMacroPool(dem?)` and
`createFieldPool(dem?)` all take a `DemSource | null`. A worker that never sees it
keeps `dem = null` and bakes the pure procedural field, which is what the tests pin.
Workers therefore import `world/dem/demMap.ts` too - still pure data, still no DOM.

Tests: `pool.test.ts` (mock workers: dispatch order, cancellation, transfers,
dispose, submit burst < 4 ms, `$progress` routing that does not free a slot),
`terrainJob.test.ts` (bit-exact height vs `sampleGrid`, normal reconstruction,
minY/maxY exactness, abort), `macroJob.test.ts` (progress monotone and ends on
the last row; byte-stable per seed), `fieldJob.test.ts` (byte-stable per seed and
different across seeds, every byte in range, the baked canopy is the one BEFORE the
slope cut, the cut actually cuts on a face, full-resolution bake inside the startup
budget).
