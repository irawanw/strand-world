# `src/render/clouds` - the cloud layers

The original PW4 sheet is one flat layer of cloud at `CLOUD_V1.baseYm`, drawn
**inside the sky function** (`../shaders/lib/clouds.glsl`) rather than as its own
mesh. Because the dome, the sea's mirror and the terrain's fog all call
`cloudOverSky()`, the weather in the sky, in the water and over a distant ridge is
the same field at the same moment, and there is no second sky to keep in sync (the
same trick PW1 used for the horizon).

On the WebGL2 path the sky traces the volumetric Cloud Lab layer
(`lab/cloudLabSystem.ts` + `lab/cloudLabGlDevice.ts`) into an upper-hemisphere
equirect `RGBA16F` RenderTarget and sets `U.uCloudLabOn = 1`; `cloudOverSky()` and
`cloudOverSkyMean()` sample that map instead of the sheet while `uCloudLabOn > 0.5`.
On the WebGPU/TSL path `createCloudLabSystem` builds `lab/cloudLabWebGpu.ts`, which
runs the same three passes as raw WGSL compute on three's device and writes a
`StorageTexture`. The trace functions (`advect`, `boundary`, `scatter`,
`intersect`, `integrate`) live once in `shaders/cloudlab/webgpuLayer.wgsl`; the
map entry point is `webgpuLayerMain.wgsl` and the per-pixel screen entry point is
`webgpuScreen.wgsl`.

When the WebGPU post pass is armed (`postArmed()`), `CloudLabSystem` also creates
`screen/cloudScreenWebGpu.ts`, hooked into `PostSystemWebGpu.composite()` after
the scene drew and before bloom:
* **trace** (half-res, 2x2 Bayer checkerboard, 1/4 of the half-res pixels per
  frame, compact dispatch; every 4th frame skips the trace pass and reconstructs
  from history only, cost duty 3/4): per-pixel ray from the camera through the post
  target's multisampled scene depth, dropped into the SAME Cloud Lab look code
  (`integrate` with `tMaxKm` = geometry hit distance, blanket capped at 12 km;
  the final step of a geometry-limited ray is shortened to end exactly at the
  hit and sampled at its midpoint, and the step-start dither is a white PCG hash
  of pixel + frame so no depth-contour or grating bands appear in the fog).
* **reconstruct** (`webgpuRecon.wgsl`): traced pixels copy `curCol/zCur`; the
  others reproject last frame's ping-pong result through `prevViewProj` and
  clamp it into the traced neighbours' min/max (history resets on frame 0,
  resize, > 200 m jump or > 30 deg turn); writes the half-res `rayLim` view
  depth for the bilateral upsample.
* **apply** (`screen/cloudScreenApply.ts` + `webgpuApply.wgsl`): full-res
  depth-aware bilateral upsample (rejects neighbours whose `rayLim` differs
  from the pixel's view depth by > 10 %, falls back to the nearest-depth
  neighbour; sky uses plain bilinear) into a full-res `StorageTexture`, drawn as
  one full-screen quad INTO the scene target with premultiplied-over blending
  (`dst*T + cloud`), so bloom and grading see the clouds.
While the screen pass runs `U.uCloudScreenOn = 1`: the sky dome shows clear sky
(`skyTsl.ts` select) and the screen pass owns the clouds; the equirect map is
still traced at `mapWidthScreen` (2048 config, x quality) for the sea/far fog
and as the fallback, in row bands sized by a ray budget adapted to
`mapMsBudget` (0.4 ms) and capped at `mapMaxRows` (8) rows per band. On WebGL, or if the screen pass fails (one console.warn
and `uCloudScreenOn = 0`), the dome composites the equirect map as before.
`__STRAND.info().cloudMs = { screen, apply, map }` reports the rolling 30-sample
GPU ms of the trace+reconstruct, upsample, and map passes (timestamp-query).
`?clouds=0` or a failed Cloud Lab boot leaves the old sheet path active.

| file | what it is |
|---|---|
| `cloudField.ts` | `createCloudTexture(seed, size)`: bakes `world/cloudNoise.ts` into a wrapping, mipmapped RGBA8 `DataTexture` (`flipY = false`, `NoColorSpace`: it is data, not a picture) |
| `cloudSystem.ts` | the sheet system: binds the texture to `U.uCloudTex`, copies the `CLOUD_V1` knobs into `U.uCloudShape/uCloudGeom/uCloudShadow` every frame, and writes `params.cloudShadow` |
| `lab/cloudLabCatalog.ts` | Cloud Lab family spans/centres/extinction constants (MIT; see `THIRD_PARTY_NOTICES.md`) |
| `lab/cloudLabForm.ts` | deterministic seeded ellipsoid form scaffold (`112 x 80 x 112` R8) |
| `lab/cloudLabGpu.ts` | raw WebGL2 3D volumes and the field bake, light bake and equirect trace passes |
| `lab/cloudLabGlDevice.ts` | WebGL2 `CloudLabDevice`: owns the `RGBA16F` target behind the map and resets three state after raw GL calls |
| `lab/cloudLabWebGpu.ts` | WebGPU `CloudLabDevice`: raw WGSL compute bakes + mip chains + banded map trace into a `StorageTexture` |
| `lab/cloudLabDevice.ts` | the backend contract shared by `cloudLabSystem.ts` and both devices |
| `lab/cloudLabSystem.ts` | the system: loads `cells.dat`, owns bake policy, banded map budget, screen-pass lifecycle, publishes `U.uCloudLabTex`/`U.uCloudLabOn`/`U.uCloudScreenOn`/`params.cloudMs` |
| `lab/cells.dat` | Cloud Lab's 96³ RGBA noise tile (shipped as a hashed asset) |
| `screen/cloudScreenWebGpu.ts` | WebGPU screen cloud pass: trace + reconstruct submits, half-res working/ping-pong textures, `Screen` uniform, timers |
| `screen/cloudScreenLayouts.ts` | explicit bind-group layouts (trace 0..13, reconstruct 0..8, apply 0..4) and the `StorageTexture` factory |
| `screen/cloudScreenApply.ts` | full-res upsample compute + the `MeshBasicNodeMaterial` blend quad (premultiplied over, dst*T + cloud) |
| `screen/gpuPassTimer.ts` | WebGPU timestamp-query timer (rolling mean of 30, readback skipped while busy) |
| `../../shaders/cloudlab/` | adapted Cloud Lab shaders: `volume.glsl`, `bake.glsl`, `layer.glsl` (WebGL) and `webgpu*.wgsl` (WebGPU: shared look `webgpuLayer.wgsl`, `webgpuLayerMain.wgsl`, `webgpuScreenCommon.wgsl`, `webgpuScreen.wgsl`, `webgpuRecon.wgsl`, `webgpuApply.wgsl`) |

## Data layout

`U.uCloudTex` is the seed's field: RGBA8, `CLOUD_V1.textureSize`², periodic in
both axes (`RepeatWrapping`), texel = `(z/scaleM, x/scaleM)` in **tile** units -
one uv unit is one `scaleM` metre tile. Channels are scale bands (R coarse
weather, G medium, B fine, A a decorrelated detail term); see
`../../world/README.md`.

| uniform | meaning | writer |
|---|---|---|
| `uCloudTex` | the baked field | this system |
| `uCloudShape` | `(cover, density, edge softness, haze distance m)` | this system, from `CLOUD_V1` |
| `uCloudGeom` | `(sheet Y m, thickness m, tile size m, Henyey-Greenstein g)` | this system |
| `uCloudShadow` | how much the sheet darkens the ground key light | this system |
| `uCloudLit`, `uCloudAmbient` | linear radiance of the key and of the sky at the sheet | `../light.ts`, so night clouds are moonlit |

## Invariants

* The bake is deterministic, so a seed uploads byte-identical bytes on every box
  and in every screenshot (`world/cloudNoise.test.ts` pins texels).
* `cloudShadowAt()` (ground) and `cloudThrough()` (the sheet's own terminator)
  walk the same two taps up the sun, so a shadow on the ground always sits under
  the cloud that casts it.
* `params.cloudShadow` is the CPU twin of the ground tap. If a shot shows the
  ground darkening while it reads 0 - or the reverse - the CPU and GPU uv math
  have drifted apart.
* The system reads `uTime`, `uWindDir` and `uWindSpeed`, so it is registered
  after `render/wind.ts` in `app/systems.ts`.

## Tests / how to change safely

The field itself is tested in `src/world`; the shader has no unit test - judge it
with the `sky_*` and `cloud_shadow` shots (`npm run shots`), and watch
`info().cloudShadow` in `shots/latest/report.json`. Changing the uv formula, the
band weights or the tap count means changing `shadowAtEye()` in `cloudSystem.ts`
in the same commit. The screen pass is judged on the 3060 with
`bench/remote/cloud_cams.mjs` (plates + `info().cloudMs`) and
`bench/remote/cloud_frametimes.mjs` (frame-time spikes); never add look maths in
the screen WGSL - edit `webgpuLayer.wgsl` so map and screen stay identical, and
keep the `Screen` uniform layout in lockstep with `webgpuScreenCommon.wgsl`.
