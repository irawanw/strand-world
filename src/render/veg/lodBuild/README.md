# `render/veg/lodBuild` — the kind-agnostic LOD builder (OAK4 Step E)

Pure, worker-safe library. No three.js, no DOM, no clock, no kind names in code (the
`build.test.ts` ratchet greps for them, same spell list as `tools/arch_check.mjs`). A kind is
a catalog row; this folder only knows geometry arrays.

## Data layouts

| File | Owns |
|---|---|
| `types.ts` | `KindParts` input (connected meshes, element sets, templates, wind axes) and `KindLevel` output. Every index is `Uint32`. |
| `connected.ts` | meshopt edge-collapse of a connected mesh. `simplifyWithAttributes` keeps normal+uv; `compactMesh` remaps **all** attributes together, so the wind-node id survives. |
| `elements.ts` | Morton halving with coverage-measured **cumulative** growth (the L7a volume rule, generalised from leaves to any repeated piece), plus baking survivors into flat polygons at a chosen outline tier. |
| `merge.ts` | concatenate connected + baked elements into one indexed geometry with `position, normal, uv, aPart, aAxis, aLight, aRank`. |
| `build.ts` | `buildLevels(parts, cfg, simp)` orchestrator and `loadSimplifier()` (dynamic wasm import). |

`aPart` 0 = connected (wood/stem/body), 1 = element (leaf/blade/petal/pebble). `aAxis` is the
wind axis id; a connected vertex's scaffold node is mapped through `axes.nodeAxis` before
merge. `aLight`/`aRank` carry per-piece variation; connected vertices leave them at 0.

## Tests

`build.test.ts`: determinism, monotonic triangle/element counts and error, merged-geometry
index bounds and attribute lengths, the growth cap and floor set, element-only / connected-only
kinds, and the no-species ratchet.

## How to change safely

A contract or tuning change is a builder version bump (the worker cache key includes it).
Add an attribute in `merge.ts` **and** the runtime vertex layout in the same commit. The
coverage grid is shared between build and audit — keep it that way or level counts stop
being comparable.
