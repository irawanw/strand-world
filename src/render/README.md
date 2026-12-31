# src/render

three.js rendering layer. Consumes CPU-produced data (textures, scatter lists);
never computes terrain height itself (see ARCHITECTURE "Height source of truth").

Terrain streaming (P1.4) lives in `terrain/`:

| Module | Role |
|---|---|
| `terrain/quadtree.ts` | pure CDLOD traversal + morph ramp (tested in Node) |
| `terrain/nodeGeometry.ts` | the one shared 65x65 lattice + skirt geometry |
| `terrain/terrainMaterial.ts` | per-node ShaderMaterial; resolves `#include "lib/..."` |
| `terrain/terrainSystem.ts` | frustum-culled streaming: requests, cancels, textures, uniforms |
| `terrain/nodeCull.ts` | the node's cull box: XZ square + the chunk's real height range + skirt |
| `terrain/heightProbe.ts` | CPU replica of the drawn surface; proves mesh == `H` at the eye |
| `terrain/edgeBlend.ts` | which node edges face a coarser ring (rim normal blend) |
| `terrain/seamCheck.ts` | the ring-crease metric: worst normal angle across shared edges |
| `shared/uniforms.ts` | the ONE shared uniform object `U` every material spreads (PW1 step 0) |
| `light.ts` | the light rig: time of day -> sun/moon key, hemisphere ambient, sky uniforms, exposure (PW1) |
| `shadow/cascadeFit.ts` | pure shadow-cascade fit: slice bounding sphere, light basis, texel snap, `SHADOW_BIAS` (tested in Node; the system arrives in R1 CP1.2) - see `shadow/README.md`
| `sky/skyModel.ts` | solar geometry + atmospheric transmittance (pure TS, tested in Node) |
| `sky/skyDome.ts` | the sky dome: analytic sky + sun disc + night stars/moon, one draw call |
| `shared/glslIncludes.ts` | the one `#include "lib/x.glsl"` resolver every ShaderMaterial uses |
| `water/waterSurface.ts` | the PW2 sea: one camera-centred transparent quad at the sea line |
| `wind.ts` | the PW3 wind system: samples `world/wind.ts` at the eye; sole writer of the wind slots of `U` |
| `clouds/cloudField.ts` | the PW4 cloud field as a wrapping, mipmapped `DataTexture` |
| `clouds/cloudSystem.ts` | the PW4 layers (high sheet + low bank): binds the field, publishes the `uCloud*` and `uFogBank` uniforms, and samples the CPU twins at the eye into `params.cloudShadow` (shade above) and `params.cloudBank` (bank cover around, which drives the in-cloud fog) |
| `weather/rainSystem.ts` | the PW5 rain: one instanced streak mesh, ground wetness, splash rings on the sea; sole writer of the `U.uRain*` / `U.uWet*` slots (details in `weather/README.md`) |
| `materials/materialLibrary.ts` | the PM1 ground pack: loads `public/materials/` into two `DataArrayTexture`s and owns the `U.uMatAlbedo` / `U.uMatNormalRough` slots (details in `materials/README.md`) |

Planned modules:

| Module | Role |
|---|---|
| `aerial.ts` | aerial perspective + height fog (P3/P8) |
| `water.ts` | river/lake meshes, water shader (P7) |
| `vegetation.ts` | GPU grass, ground cover, wind (P6) |
| `post.ts` | postprocessing chain (SMAA, bloom, AO via n8ao, tonemap) (P9) |

## Sky and light (PW1)

One number drives the whole look: `params.timeOfDay` (a fraction of the solar
day). `light.ts` converts it into the astronomical sun direction, the key light
(sun by day, moon when the sun is down), the hemisphere ambient, the sky-model
uniforms and the tone-mapping exposure, and writes them into the shared uniform
object `U` (`shared/uniforms.ts`). Every material spreads `U`, so there is one
instance of each value in the process: nothing is copied per material, per node
or per frame, and no material can shade under a different sky than the dome
draws. `App.params` keeps telemetry only.

The scattering model itself lives once, in `src/shaders/lib/sky.glsl`, and is
used by the dome (`sky/skyDome.ts`) and by the terrain fog
(`shaders/terrain.frag.glsl`), so the horizon and the aerial perspective are the
same function at any hour. Its CPU twin for the sun's colour and position is
`sky/skyModel.ts` - change the extinction constants in both or the sun's hue and
the sky's hue drift apart.

## Sea surface (PW2)

`water/waterSurface.ts` draws the sea as one camera-centred transparent quad at
`WATER_V1.seaLevelM`. The depth look is NOT in it: `shaders/terrain.frag.glsl`
knows its own world Y, so the bed tints toward `uWaterDeep` by
`1 - exp(-depth * uWaterAbsorb)`, and the surface is only a Fresnel mirror of
`skyRadiance()`, a glint on the key light, and the analytic slope of five
crest-modulated sine bands as a normal - each band-limited by its own screen-space
phase step, so the far sea is a mirror and not moire. `waterSurface.ts` is the
single writer of the sea slots of `U` and runs in the transparent pass
(`depthWrite: false`, `renderOrder 1`), so the bed is already in the buffer when it
blends.

## Wind (PW3)

`wind.ts` samples the pure field in `src/world/wind.ts` at the camera and is the
single writer of `U.uWindDir` / `U.uWindSpeed` / `U.uGust`. It runs after
`light.ts` because it reads `U.uTime`. Everything else happens on the GPU:
`../shaders/lib/wind.glsl` is the twin sampler a pass includes, and
`water.frag.glsl` steers its crest heading and scales its amplitudes with the
local gust, so no per-frame CPU loop touches the sea. The two lattices are
different noise implementations, so their PATTERNS are decorrelated while scale,
drift, bounds and mean agree - each effect reads exactly one side.

## Rain (PW5)

`weather/rainSystem.ts` draws every drop from one instanced mesh whose vertex
shader solves a drop's position in closed form from its seed and `uTime`, inside a
box that follows the eye; the sea's splash rings are hashed per cell in
`shaders/lib/rain.glsl`. Nothing is simulated on the CPU, so rain is one draw call,
zero uploads, and reproducible at a given sim step. The only CPU state is ground
wetness, a lagged copy of `params.rainAmount`, published as `uWet` and read by
`terrain.frag.glsl` (flat ground only) and `water.frag.glsl` (lower Fresnel F0).
Rain is the one pass that reads `uSeaLevel`, which `waterSurface.ts` owns: a drop
below the sea line fades rather than drawing on a surface that writes no depth.
Judge it with the `rain_sea` / `rain_ground` poses, which `tools/shots.mjs` steps
to sim step 600 so wetness has saturated.

Invariants: shaders import shared chunks from `src/shaders/lib/`, resolved by
`shared/glslIncludes.ts` so one chunk list serves every material; uniform lists
documented in each shader header. The sea's invariant is that its mesh never moves
in Y and its waves are normal-only - the shoreline stays a depth test against
land, never a clipping problem.

Terrain visibility invariant (P1.6b): every resident mesh is hidden at the top
of the frame and only the traversal's emitted partition is shown, so a chunk
that left the drawn set can never draw through the camera. `heightProbe.ts` is
the check for it - it replays the vertex shader's morph/texel math on the CPU,
and `tools/shots.mjs` fails any shot where the drawn mesh and `H` disagree by
0.2 m or more at the eye.

Terrain cull invariant (P2.0a): a node is drawn only when the box built by
`nodeCull.ts` - its XZ square, the chunk's exact minY/maxY from the worker, and
the skirt it extrudes downward - meets the view frustum. The P1.4b test used the
template geometry's flat bounding sphere at y = 0, which parked an 800 m chunk at
sea level, below the bottom frustum plane of a level camera: the ground the
player looked across vanished (only the far rings survived, whose own spheres are
hundreds of metres tall). `nodeCull.test.ts` pins both halves - in-view nodes
survive, off-view nodes are culled - and the `fly_level` pose (60 m above a 700 m
flank, pitch 0) fails `tools/shots.mjs` if the bottom quarter of the frame comes
out sky-coloured. That pixel gate is only meaningful for a level camera over near
ground, which is why it is opt-in per pose (`"groundBelow": true`).

Terrain normal invariant (P2.0b1): each chunk texture carries four normal
channels in one RGBA16F texture - `xy` (own lattice) and `zw` (parent-step
lattice), plus the two bilinear mixes toward them. (RGBA16 UNorm is NOT a core
WebGL2 format: without `EXT_texture_norm16` the upload reads as garbage, which is
why the first version of this fix changed nothing on screen.) The fragment shader
picks a channel from the morph ramp at the SURFACE point - never the per-node
factor, which differs across a border - and a per-edge weight from `edgeBlend.ts`
that is binary: +1 on an edge whose neighbour cell is covered by a one-level-
coarser node (shade with `zw`, which is that neighbour's own channel bit for bit),
-1 on every other edge (keep own; the rim is a central difference at the half-step
so same-level rims already agree texel for texel, where a clamped one-sided
difference disagreed by 5-19 deg - the line the user saw). Shading therefore never
morphs; only the geometry does. A corner texel belongs to two edges and can serve
only one, so its weights cancel and it shades with the ramp: one texel per
four-way junction, and `seamCheck.ts` skips the two corner samples per edge.
`tools/shots.mjs` fails any pose whose worst shared-edge angle exceeds 2 deg; the
`top` pose (300 m above a hill, pitched down) is where a ring line is obvious.

## TSL texture nodes

`tsl/textureNodeFastUpdate.ts` is installed once from `backend.ts` on the WebGPU
path. three's `TextureNode.sample(uv)` clones the base node with the base's null
uvNode, so the constructor's `updateMatrix = (uvNode === null)` rule leaves every
sampled clone with a uv-matrix uniform and `updateType = OBJECT`; three then calls
`TextureNode.update()` for each texture of every draw of every pass (main, shadow
cascades, sea mirror and refraction) and the shader multiplies every uv by a mat3.
The patch clears `updateMatrix` for explicit-uv sample clones (unless the texture
sets `userData.keepUvMatrix = true` to read repeat/offset/rotation through
`.sample()`), keeps three's original update for nodes that own a matrix uniform,
and registers matrix-less nodes that own a flip-Y uniform for one refresh per frame
from `App.renderFrame` (`refreshTextureFlips()`, before shadows and sea passes; the
value is read from `n.value` so a per-draw bag swap on the base is followed).
`?tncheck=1` keeps three's per-object path alive for those nodes and counts
flip-class mismatches into `__STRAND.info().tnMismatch` (with `tnFlipNodes`,
`tnRefreshMs`, `tnMismatchMaterials`). On r186 `WGSLNodeBuilder.isFlipY()` is false,
so WebGPU sample nodes build no flip-Y uniform and the flip list is empty; the
mechanism still covers a builder that emits one.
