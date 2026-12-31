# `src/render/shadow` - the sun's shadow cascades (realism R1)

What lives here: the math and the system behind `?real=1` shadows. Everything is behind the
`REAL_SHADOW` define (`docs/realism/README.md` §5), so with the flag off the live game renders
exactly what it rendered before R1.

| file | what it is |
|---|---|
| `cascadeFit.ts` | pure cascade placement: the bounding sphere of a frustum slice, the light basis, the texel snap, `SHADOW_BIAS`. No renderer, no `Camera`, no config - testable in Node. |
| `cascadeFit.test.ts` | the four invariants SHADING.md §4 depends on, plus the bias matrix. |
| `shadowSystem.ts` | the `shadow` System: three depth targets, the fitted ortho cameras, every `uShadow*` uniform, the caster swap in `render()`, `benchHide`. From CP1.3 the passes draw whatever has registered; with nothing registered they are three clears (which is what a live page runs, since a live page has no system at all). Since CP1.4b a frame fits and draws ONE set of cascades - `shadow.staggerFar`: c0 every frame, c1 on even frames, c2 on odd ones, frame 0 all three (`?rk=STAGGER` = all three every frame, the CPU-side arm `realKilled` reads) - because a map and the matrix that looks it up must be from the same frame. |
| `horizonBake.ts` | the CP1.8 skyline map: `bakeHorizonField` marches the DEM into two RGBA8 targets (four azimuths each) once at boot and publishes the `uHorizonA`/`uHorizonB`/`uHorizon` singletons the ground bag spreads; `horizonTanCpu` + `demSampleCpu` are its CPU twin and `probeHorizonBake` (`?real=1&dbg=65`) reads 16 texels back against it. CP1.9s added the map's second reader and a fourth singleton, `uSkyAo` (= `horizon.skyAo`, written only when a bake succeeded): `lib/horizon.glsl horizonSkyVis()` reads the same two textures as the fraction of sky a point sees and scales the hemisphere ambient of ground, grass, forbs and stones (`?real=1&dbg=66`).
| `horizonBake.test.ts` | the twin's invariants on a synthetic ridge: max-over-the-ray, the texel-resolution tangent of a wall, the 8-way azimuth table, and the pre-bake identity (`uHorizon.w` 0, 1x1 zero stand-ins).
| `shadowCasters.ts` | who draws into the maps: `SHADOW_LAYER`, `registerCaster`, `castersFor(cascade)` by bitmask, `ALL_CASCADES`, `FAR_CASCADES` (the two far splits, which is the range of a lod that only exists past 80 m - a billboard, CP1.5), `NEAR_CASCADES` (still the near-only end of the scale; CP1.5 moved the crowns and shrubs off it, because a mask that stops at 40 m under a tree that lives to 80 m is a shadow that pops in at the seam), and `depthMaterialFor` (the cached depth variant, uniforms shared by reference so casters animate with the main pass). Registered today: the scanned stones in all three cascades (`render/scatter/scatterSystem.ts`, CP1.3), the forb field and the near heads in cascade 0 only (`render/veg/vegShadowCast.ts`, CP1.6), and every lod of the four streamed plant kinds (`render/scatter/vegKindShadowCast.ts`, CP1.4 + CP1.5): the tree mesh, the shrub's two lods and both palm lods in all three cascades, the baked crowns in the two far ones. |

Layout / data: a cascade is described by `CascadePlacement { center, radius, texelM, basis }`.
The caller (the shadow system, CP1.2) owns the slice distances, the map size in texels and the
sun direction and passes them in; this module owns only the geometry of the fit and never reads
a global, so the same numbers reproduce in a test and in the browser.

Tests: `npm run check` runs `cascadeFit.test.ts` (vitest, no browser - three's math classes work
in Node, the way `render/light.test.ts` already does).

The skyline map (`horizonBake.ts`) is the other thing in here: it is not a shadow, it is the
DEM seen from the sun's side - a per-texel tangent of the highest ridge in each of eight
azimuths, baked once (`[horizon] baked in N ms`) and sampled by `shaders/lib/horizon.glsl`.
It shares the full-screen-bake plumbing with `materials/macroTexture.ts` through
`scatter/bakeSession.ts` (`bakeTarget`, `bakeFieldQuad`, `createBakeSession`), which is why
its draw is two passes of one NDC triangle and not a second renderer.

How to change safely: keep `cascadeFit.ts` free of `REAL_V1`, `U` and the renderer. Tunables go
in `config/realism.ts` as a `shadow` group with a `docs/TUNING.md` row (Recipe M) and are passed
down as arguments; the define `KILL_REAL_SHADOW` must stay the only switch.
