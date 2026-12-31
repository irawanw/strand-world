# src/render/water

One module: `waterSurface.ts`, the PW2 sea - the temporary global water plane
that makes every sub-sea basin read as water until P7 builds real rivers, lakes
and shores.

## What lives here

`createWaterSurface(scene, camera)` returns a `System` that owns one mesh: a unit
`PlaneGeometry` rotated into XZ, scaled by `uSize` in `shaders/water.vert.glsl`,
re-centred on the camera in XZ every frame and pinned to `WATER_V1.seaLevelM` in
Y. It is `transparent: true, depthWrite: false, renderOrder 1`, so three.js draws
it in the transparent pass - after the opaque terrain bed it blends over.

The look is split deliberately (PW2 guide):

| Job | Where | Why |
|---|---|---|
| "how deep is this?" | `shaders/terrain.frag.glsl` | the terrain knows its own world Y, so the bed mixes toward `uWaterDeep` by `1 - exp(-depth * uWaterAbsorb)` - no depth texture, no render target |
| mirror + glint + ripple | `shaders/water.frag.glsl` | Fresnel against `skyRadiance()` (the same sky the dome draws), a key-light glint, and the analytic slope of five crest-modulated sine bands as a normal, each band-limited by its own `fwidth(phase)` |
| see-through-ness | `shaders/water.frag.glsl` alpha | Fresnel-driven: straight down the tinted bed shows, grazing and fogged distance go opaque |

`waterSurface.ts` is the only writer of the four sea slots of the shared uniform
object `U` (`uSeaLevel`, `uWaterDeep`, `uWaterAbsorb`, `uBedLight`); it copies
them from `src/config/water.ts` each frame, the same one-writer pattern as the
light rig, so a GUI edit changes the surface and the bed together.

## Data layout

Nothing is baked, nothing is per-tile. The wave field is a pure function of world
XZ and `uTime`: chop along `U.uWindDir` (a fixed +X until PW3 fills it) with
`omega = sqrt(g k)`, plus a swell 90 deg across it. The quad never moves in Y, and
the waves are normal-only, so the water line cannot swim over a shoreline.

## Tests

None in Node - there is no algorithm here to test, only GLSL and a matrix. The
`sea_level` pose (golden hour, eye 4 m above the water, 3 km of open water to a
ridge) is the regression shot; `tools/scan_water.mjs` is how its spot was picked.

## How to change safely

P7 swaps this for per-body water behind the same `System` interface. Keep the four
`U` slots (terrain's bed blend depends on them), keep the follow-camera quad, and
keep the surface planar: the moment the geometry moves, the shoreline stops being
a depth-test question and becomes a clipping problem.
