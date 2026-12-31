# src/render/materials

The ground's material library (PM1), its shader skin (PM3/PM4): what the terrain is
made of, the three GPU texture arrays that carry it, the baked moisture/canopy field
the splat rules ask, and the uniform set both ground chunks read.

| Module | Role |
|---|---|
| `materialArrays.ts` | fetch + decode `public/materials/` into three `DataArrayTexture`s (`albedo` RGB, `detail` normal.xy + height, `srao` roughness + AO at half the edge); `checkManifest()` is the contract guard; `createFallbackArrays()` is the 1x1xN tint stand-in |
| `materialLibrary.ts` | the `System` that loads the pack at startup, sets the anisotropy cap, writes `U.uMatAlbedo` / `U.uMatDetail` / `U.uMatSRAO`, and reports `params.mat` |
| `fieldTexture.ts` | wraps the `field:bake` bytes in an RG8 `DataTexture` (mipmapped, clamp/clamp, `NoColorSpace`) + the 1×1 stand-in |
| `fieldLibrary.ts` | the `System` that owns `U.uField`: one bake per seed, `ready` resolves even when the worker fails (plain ground, never a hang), reports `params.fieldMs` / `fieldReady` |
| `macroTexture.ts` | the boot bake of `lib/macro.glsl`'s `groundMacro()` (`bakeMacroField`): one RGBA8 texture over `worldSizeM` plus the shared `uMacroTex`/`uMacroTexCfg`/`uMacroBakeM` singletons every consumer bag binds; `?macro=0` and WebGPU keep the compute twin; `disposeMacroBake()` for tests/hot-reload |
| `groundUniforms.ts` | the uniforms `lib/splat.glsl` + `lib/ground.glsl` declare: the rule table, the per-layer look, the distance tiers; throws when the table's layer count and the shader's `#define` disagree |
| `splatGlslLayers.ts` | reads `SPLAT_LAYERS` back out of the splat chunk text so TS and GLSL cannot drift |
| `materialArrays.test.ts` | table invariants + every `checkManifest` rejection |

The data itself lives elsewhere on purpose:

- `src/config/materials.ts` - the material table (id, CC0 asset, tile metres,
  tint, roughness, height-blend, and the PM2 rule bands). Pure data, no three.js.
- `tools/fetch_assets.mjs` - the pinned CC0 downloads (asset id + archive
  sha256) into `assets/raw/` (gitignored, ~200 MB).
- `tools/pack_materials.mjs` - `assets/raw/` -> `public/materials/{albedo,detail,srao}/<id>.webp`
  + `manifest.json` (gitignored: 2K maps are over the 5 MB per-file cap; it ships inside
  `dist/`, and `npm run shots`/`bench:3060` re-pack in `prebuild`). Runs in `prebuild`/`predev`.

## Texture layout (what the shaders sample)

All three arrays have one layer per `MATERIALS_V1` row, in that exact order, and the
pack's `manifest.json` records the ids, the pack size and which maps existed,
so a stale or reordered pack throws at load instead of mis-skinning the world.

| Array | edge | R | G | B | A |
|---|---|---|---|---|---|
| `uMatAlbedo` | 2048 | albedo (sRGB) | albedo (sRGB) | albedo (sRGB) | 255 |
| `uMatDetail` | 2048 | normal.x*0.5+0.5 | normal.y*0.5+0.5 | height, LINEAR | 255 |
| `uMatSRAO` | 1024 | roughness | AO | 0 | 255 |

Consequences a shader author must respect:

1. **No channel lives in alpha, and RGB carries everything.** WebP plus the canvas
   round trip quantises RGB under a small alpha, so a data channel there is not
   reliable; the height ramp therefore sits in `uMatDetail.b` (LINEAR) next to the
   normal it belongs to, which also means the height blend and the grain come from one
   fetch pair. The textures upload as plain RGBA8 (`colorSpace = NoColorSpace`) and the
   shader decodes sRGB on the albedo only.
2. **Normals are OpenGL convention** (`NormalGL`, +Y up); reconstruct
   `z = sqrt(1 - x*x - y*y)` after decoding, and flip `y` only if you ever feed
   a DirectX-baked set.
3. **Layer addressing** is `texture(uMatAlbedo, vec3(uv, layerIndex))`; the
   arrays wrap S/T but clamp R, so an out-of-range layer index clamps instead of
   wrapping into layer 0.
4. **`uMatSRAO` is half the edge** (roughness and AO are smooth fields, so this is the
   one texture PM4 dares to halve). The uv is per-tile either way, so a sampler needs
   no scale change - which is why `groundLayer` reads it at the same uv as the albedo.
5. **Missing maps are packed, not flagged.** Every PM4 set (Poly Haven) ships color,
   normal, roughness, AO and displacement, so the manifest currently reports
   `hasRoughness/hasAO/hasHeight` true everywhere; a set without one (an ambientCG
   leftover, or a hand-added material) gets the config's constant roughness or a
   neutral 255 written into the array instead, and the shader reads the same channels
   either way. `manifest.json` records which, for debugging only.

The macro colour bake is not an array: `uMacroTex` is one RGBA8 texture
(`macroBakePx`² over the world) storing `groundMacro() + 0.5` (all four channels
in -0.5..0.5), linear-filtered, sampled past `macroBakeM` metres by the ground
fragment and unconditionally by every grass/veg/forb vertex. The encoding is
mirrored in `shaders/lib/macro.glsl` (`groundMacroBaked`) and
`shaders/macroBake.frag.glsl` - change all three together; `?macro=0` proves the
compute twin byte-identical.

## Changing it

- New material: add a row to `MATERIALS_V1` **and** a pinned row to the matching table
  in `tools/fetch_assets.mjs` (`PH.sets` for a Poly Haven 2K asset, `SOURCE.sets` for an
  ambientCG 1K one) in the same commit, then `npm run assets && npm run check`. Poly
  Haven needs no archive hash: the tool pins the sha256 of every downloaded JPG.
- New channel or encoding: bump `format` in `MATERIAL_PACK_V1` and in
  `tools/pack_materials.mjs` together - the loader then rejects the old pack.
- Resolution: the pack runs at `--size=2048` / `--srsize=1024` with WebP quality
  `--aq=92 --dq=95 --sq=88` - 30 MB, the PM4 budget the planner cleared against a
  measured 1.55 ms GPU frame. 4K would roughly quadruple the two big arrays and needs
  KTX2/basisu first; `--size=1024` is the emergency lever if a device runs short of
  texture memory.
- The library system never fails the frame: a missing pack logs the reason and
  binds the tint stand-in, which `info().mat.pack === 'fallback'` reports.

- The field texture: `U.uField` is written only by `fieldLibrary.ts`. Changing a
  channel means `workers/fieldJob.ts`, `fieldTexture.ts` and `groundShade()` in
  `shaders/lib/ground.glsl` in one commit; `fieldJob.test.ts` pins the byte layout.
- Draw-cost knobs (how many layers sample at what distance, triplanar switch,
  anti-repeat share) are `SPLAT_V1.render`, never a literal in the shader; they
  change the cost and the look, never which material wins.

## A realism uniform group (RL1.7, `docs/realism/R1_light_shadow.md` CP1.7)

A group like `REAL_V1.sward` arrives in three places at once, and a fourth checks it:

- the **type** in `groundUniforms.ts` (the interface), because `shaderUniforms.test.ts`
  scans THAT file for the key, not the group builder;
- the **value** in `groundUniformGroups.ts`, written as `realGroupArmed('SWARD') ?
  REAL_V1.sward.<field> : <the live identity>` - a live page and a `?rk=SWARD` page must
  both get the identity, or the attribution pair measures nothing;
- the **term** in the shader chunk, guarded `#if defined(REAL_SWARD) &&
  !defined(KILL_REAL_SWARD)`, with the define requested from `terrainMaterial.ts`'s
  `realDefines({ ..., SWARD: true })` and the variant added to `tools/glsl_check.mjs`.

The define alone is not enough: `?rk=` is a shader mechanism and most of a realism term is
a uniform VALUE, which no define can remove (`realGroupArmed` in `shared/realDefines.ts`).
