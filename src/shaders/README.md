# src/shaders

`.glsl` files imported with `?raw` (Vite). Shared chunks in `lib/`:

| Chunk | Provides |
|---|---|
| `lib/sky.glsl` | the one analytic sky — `skyRadiance(dir, sunDir)`, sun/moon discs, stars (dome, terrain fog, sea reflection) |
| `lib/lighting.glsl` | sun/hemisphere lighting terms shared by all materials: `hemiLambert`/`hemiLambertAO` (scanned AO darkens the ambient hemisphere only, so a crack keeps its sunlit rim) and `sunSpec` (a roughness-driven, wetness-sharpened sun lobe) |
| `lib/fog.glsl` | height fog + aerial perspective blending |
| `lib/wind.glsl` | GPU twin of `world/wind.ts` (PW3): `windAdvect`/`windGustAt`/`windAt`; takes its parameters as arguments and declares no uniforms — the pass that includes it owns those |
| `lib/clouds.glsl` | the PW4 cloud sheet: `cloudOverSky(...)` composites it into any sky colour, `cloudShadowAt(groundXZ, ...)` gives the shade it casts; declares its own `uCloud*` uniforms (like `lib/sky.glsl`) and must be included **after** it |
| `lib/rain.glsl` | the PW5 rain look: `wetAlbedo(albedo, upness)` darkens and saturates flat ground, `rainRippleGrad(p, t, cell, life, maxR, sigma, amp, pxM)` returns the slope of the splash-ring lattice for the sea; declares `uWet`/`uWetDarken` like the other weather chunks |
| `lib/splat.glsl` | the PM2 ground rules, GPU half of `world/materials/splat.ts`: `splatBand`/`splatScore`/`splatTop`, the PM3 border warp `splatWarpS`/`splatWarpH` (twin of `world/materials/warp.ts`), and the `uMat*`/`uSplatFloor`/`uWarpA` uniforms it declares |
| `lib/hextile.glsl` | PM4 anti-repeat: the Mikkelsen hex frame (`hexGrid`/`hexCen`/`hexRot`/`hexFrame`, port of `mmikk/hextile-demo` @43c3ed7) plus `hexUvScale`, which converts its frame units back to texture-tile units so a hex cell can be N tiles wide; declares `uHexA` |
| `lib/cuts.glsl` | the R2 LOD cut blend, GLSL twin of `world/height/cuts.ts`: `cutBlendWeights(d)` + `blendCuts`, used by the vertex shader for the silhouette and by the fragment shader for the shade normal |
| `lib/ground.glsl` | the PM3 ground material: `groundShade(world, meshNormal, viewZ, tex, out albedo, out normal, out layer, out slopeDeg)` samples the packed arrays with height blending / triplanar / anti-repeat and the `biomeShift()` colour drift; curvature comes from channel `a` of the node height texture (baked by `workers/terrainJob.ts`), never from height taps. Must be included **after** `lib/splat.glsl` (it calls `splatTop`, and `resolveGlsl` does not recurse) |
| `lib/ground.glsl` | the PM3/PM4 ground material: `groundShade(world, meshNormal, landformN, viewZ, tex, out albedo, out normal, out layer, out slopeDeg, out sr)` samples the three packed arrays at three scales — hex-tiled meso (top two layers only), a procedural luminance micro grain, an aperiodic macro colour swing — with height blending, triplanar on steep faces and the `biomeShift()` drift; the rules threshold on `landformN` (the low cut's slope), `sr` is the winner's scanned (roughness, AO). Curvature comes from channel `a` of the node height texture (baked by `workers/terrainJob.ts`), never from height taps. Must be included **after** `lib/splat.glsl` and `lib/hextile.glsl` (it calls `splatTop` and `hexFrame`, and `resolveGlsl` does not recurse) |
| `lib/shadow.glsl` | RL1: the sun's cascaded shadow — `sunShadowAt(world, geoNormal, viewZ)` answers the key's coverage (1 lit, 0 shadowed) from the three depth maps and matrices `render/shadow/shadowSystem.ts` writes each frame. Compiles only under `REAL_SHADOW` (and takes its tap count from `SHADOW_PCF`), so a live program contains none of it. `uShadowSplit` is declared by the including unit when it needs the edges for a debug view too (`terrain.frag` defines `STRAND_SHADOW_EDGES` first) |
Invariants: every shader file starts with a header comment listing uniforms,
varyings, and coordinate spaces. Copy-pasting lib chunks into materials is
forbidden; import them. A chunk declares the shared `U` uniforms it reads, so a
shader must include each chunk **at most once** - `resolveGlsl` replaces every
marker, and a second copy would be a redeclaration error in the driver.

Pass sources: `terrain.{vert,frag}.glsl`, `water.{vert,frag}.glsl`,
`rain.{vert,frag}.glsl` (PW5: instanced streaks, which read `uTime`/`uWindDir`/
`uRainAmount`/`uSeaLevel` from `U` and need no chunk) and
`skyDome.{vert,frag}.glsl` (PW4 moved the dome's GLSL out of the TS file so it
can use `#include` like every other pass), and `shadowDepth.frag.glsl` (RL1
CP1.3: the caster's depth-only fragment - the same dissolve and alpha test as the
colour pass, no colour - paired with each caster's own vertex shader by
`render/shadow/shadowCasters.depthMaterialFor`, never built on its own).

(`lib/noise.glsl` is planned for P3, when a material needs texture noise; it does
not exist yet.)
