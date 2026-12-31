# src/render/shared

## OAK4 shared systems (family-neutral: no crossFamily debt)

This folder also holds the kind-agnostic vegetation systems that more than one
family imports, so neither the props nor the plants family owns them:

- `windAxes.ts` / `windPose.ts` (+ `../../shaders/windPose.*`): the hierarchical
  wind axis table and the one-pass GPU pose service (OAK4-C). Any kind with an
  axis table can sway with one quaternion rotate per vertex.
- `buildData.ts` / `buildWorker.ts` / `treeCache.ts` (OAK4-B): the PURE data stage
  of a tree build (grow -> radii -> chains -> wind axes -> leaves -> packed typed
  arrays), its Web Worker wrapper (transfer, never copy), and the IndexedDB cache
  (`strand-trees`, key `profileHash|seed|BUILD_VERSION`). `buildData.ts` imports no
  three.js and runs in Node (`buildData.test.ts` pins a golden checksum); the
  main-thread assembly is `lab/tree/scLines.stageOakSC(prebuilt)` +
  `sotmLeaves.sotmLeafLod`. `BUILD_VERSION` must be bumped on any data-stage retune.

---

Two files: `uniformTypes.ts` (the `SharedUniforms` interface - every slot, its type,
writer and readers) and `uniforms.ts` (the values: stand-in textures and the
`U` singleton built from per-group builders).

`U` holds one `THREE.Uniform` per lighting/sky/weather knob. Every
`ShaderMaterial` spreads it (`uniforms: { ...U, ...own }`), so a name lives in
exactly one place and `render/light.ts` writes it once per frame. The sky dome
and the terrain therefore cannot shade under two different skies, and a float
uniform (`uSkyMoon`, `uFogDensity`) costs nothing per material - the earlier
per-node copy loop is gone.

`realDefines.ts` is the realism mode's define bag: `{ REAL_<F>: '' }` for the features
whose config group is enabled, but only while `?real=1` armed the page, plus the
`?rk=` kills as `KILL_REAL_<F>`. A live URL gets `{}`, so the shipped programs are
byte-identical (docs/realism/README.md 5).

## Layout

| Group | Names | Written by |
|---|---|---|
| clock | `uTime` | `light.ts` (fixed-step seconds) |
| key light | `uSunDir` (astronomical), `uKeyDir`, `uKeyColor` | `light.ts` |
| ambient | `uSkyColor`, `uGroundColor` | `light.ts` |
| sky model | `uSkyParams`, `uSkyTune`, `uSkyMoon` | `light.ts` from `config/sky.ts` |
| fog | `uFogDensity` (1/m), `uFogHeight` (base m, e-folding m) | `light.ts` from `config/lighting.ts` |
| sea | `uSeaLevel`, `uWaterDeep`, `uWaterAbsorb`, `uBedLight` | `water/waterSurface.ts` from `config/water.ts` (terrain reads them to paint the bed) |
| tone map | `uExposure` | `light.ts`; App pushes it to `renderer.toneMappingExposure` |
| day state | `uDay`, `uNight` | `light.ts` (clouds PW4, weather PW7 read these) |
| weather slots | `uWindDir`, `uWindSpeed`, `uGust` (PW3), `uCloudCover` (PW4), `uWet`, `uSnow`, `uLightning` (PW7) | the pass named in the comment; 0/default until then |

## Invariants

- Never replace a `.value` object: write into it (`.copy`, `.set`, `.r = ...`).
  Replacing un-shares the value, and materials keep drawing the old one.
  `light.test.ts` pins this with an identity check.
- One writer per name. `App.params` holds telemetry only (lod counts, player,
  macro bake), never lighting - that duplication is what this module removed.
- Names must match the `.glsl` declarations exactly.

## Tests

`src/render/light.test.ts`: the rig writes in place, mirrors
`SKY_V1`/`LIGHT_V1` each frame, and a terrain material's `uSunDir` is *the same
object* as `U.uSunDir` (identity, not equality).

## How to change safely

A knob one material owns stays private to that material. A knob two materials
read goes here first, then the shader declares it. `createSharedUniforms()`
exists so tests get an isolated copy instead of fighting over the singleton.
