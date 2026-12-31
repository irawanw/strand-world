# `src/render/weather` - rain (PW5)

One instanced mesh of streaks plus the uniforms that make the ground wet and the
sea dimpled. The design decision worth stating: **nothing here is simulated on the
CPU**. A drop's position is a closed form of `(its seed, uTime)` inside a box that
follows the eye, so rain costs one draw call, zero buffer uploads and zero
per-instance CPU, and a screenshot at sim step 600 is the same picture on every box
(AGENTS: determinism). The alternative - a CPU particle pool - would move tens of
thousands of floats per frame to buy nothing.

| file | what it is |
|---|---|
| `rainSystem.ts` | the system: builds the instanced quad + per-instance seeds from `core/rng.ts` (purpose `rain-drop`), owns the streak material, integrates ground wetness, and writes the four `U` slots below |

There is no `world/` twin on purpose: rain is presentation, not world data. The
impact lattice on the sea is hashed on the GPU (`shaders/lib/rain.glsl`), and the
falling streaks are seeded on the CPU; they are deliberately **not** correlated,
the same way `lib/wind.glsl`'s noise twin is not a copy of `world/wind.ts`. Rings
do not have to land under a particular streak.

## Data layout

The geometry never changes after `init()`: a 4-vertex unit quad (`x` across the
streak, `y` along it) plus a `Float32Array(drops * 3)` of per-instance seeds.
`shaders/rain.vert.glsl` turns one instance into a camera-facing ribbon:

```
prog  = fract(seed.y + uTime * fallMps / boxH)   // 0 top -> 1 bottom, wraps
drop  = cameraPosition + (seed.xz * 2 - 1) * box.xz + (1 - 2*prog) * box.y + windDrift
pos   = drop + dir * (y - 0.5) * streakLen + across * (x - 0.5) * widthPx * worldPerPx
```

`worldPerPx` comes out of `projectionMatrix[1][1]` (= cot(fov/2)), which is why the
streak width is specified in **screen pixels**: a millimetre-wide drop at 40 m is a
twentieth of a pixel and flickers.

| uniform | meaning | writer |
|---|---|---|
| `uRainAmount` | intensity 0..1 (`params.rainAmount`: a pose, `?rain=` or the GUI) | this system |
| `uWet` | ground wetness 0..1, a **lagged** version of the amount | this system |
| `uWetDarken` | albedo multiplier at full wetness (`RAIN_V1.wetDarken`) | this system |
| `uRainRings` | `(cell m, life s, final radius m, annulus sigma m)` | this system, from `RAIN_V1` |
| `uRainRingAmp` | ring height m **pre-multiplied by the amount**, so a dry frame costs one branch in `water.frag` | this system |
| `uSeaLevel` | the line a streak stops at (m) | **read only**, written by `render/water/waterSurface.ts` |

Private to the material: `uBox`, `uFallMps`, `uStreakLenM`, `uWidthPx`, `uOpacity`,
`uViewport` (drawing-buffer px), `uStreakColor` (sky × 0.6 + key × 0.35, so streaks
are amber at sunset and near-black at night without a special case).

## Invariants

* Wetness is a first-order lag with asymmetric rates: it rises to the current
  amount in `RAIN_V1.wetRiseS` s and dries in `wetDryS`. It never exceeds the
  amount that produced it (a drizzle cannot puddle a field) and never jumps.
* The wet blend in `lib/rain.glsl` is gated on `n.y` (flat ground only), so a wet
  cliff can never be mistaken for a shadowed one.
* The mesh is `frustumCulled = false` and `matrixAutoUpdate = false`: the box is
  built around `cameraPosition` in the vertex shader, so the mesh itself is a
  point at the origin that must not be culled or moved.
* `renderOrder = 2`, after the sea's 1, so a streak blends onto the surface it is
  falling into; `depthTest` on / `depthWrite` off, so rain hides behind a hill.
* A drop below `uSeaLevel` fades out over its last metre. The sea is a transparent
  layer with `depthWrite: false`, so it hides nothing: without this fade the box
  half that sits under water (always, for a camera near the shore) draws streaks on
  top of the surface it already fell into.
* `dispose()` zeroes every slot it owns, so a second `App` starts dry.

## Tests / how to change safely

No unit test - it is a draw call and four uniform writes. Judge it with the
`rain_sea` and `rain_ground` shots (`npm run shots`), which step to sim step 600
first: `rain_ground` needs the ground to have been rained on for `wetRiseS` to have
saturated, and both need the drops off their `t = 0` seed row. `info().rain` and
`info().wetness` are in `shots/latest/report.json`; if `wetness` reads 0 in a wet
shot, the pose's `rain` field or the system's registration order is wrong.
Changing the drop count changes *which* drops exist (the seeds are indexed), never
where they are.
