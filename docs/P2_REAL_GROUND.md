# P2: a real ground, from real scans (planner 11-09 18:20, user-directed)

The user: "use real texture dirt, small rock, dirt bump etc, then the boundary between dirt and grass, that is the real problem. Find high quality textures for dirt road and dirt-grass, and mix them. Don't forget bump shading in the dirt; this is mostly important too."
References (local only): `reference/path_ref/` A and B.

## Why it looks like a cake today

- `trail.glsl:298` (F3c) deliberately gives the walked core a FLAT normal ("the walked line keeps its clean dirt normal"). There is no bump shading on the path at all. Only the pebble terms shade, and only in the margin.
- The one `dirt` layer is a smooth scan, tinted flat.

## Assets (CC0, Poly Haven 2K, through the EXISTING pipeline)

Download with `tools/fetch_assets.mjs` into `assets/raw/<id>/`, pack with `tools/pack_materials.mjs`, and add a layer in `src/config/materials.ts`. Expose them only through `assets.ts` slots.

| slot | Poly Haven id | why |
|---|---|---|
| `trailDirt` (packed core) | `dry_ground_rocks` | warm compacted grit with small stones, closest to ref A |
| `trailGrit` (worn, gravelly) | `rocky_trail_02`, alt. `gravelly_sand` (ref B's fine gravel) | grit and pebbles |
| `trailEdge` (dirt into grass) | `leafy_grass`, alt. `forrest_ground_01` | soil with grass bits, leaf and twig litter: the shoulder |
| stones (3D) | models `rock_moss_set_02`, `sand_rocks_small_01`, `rock_09` (we have `rock_07` and `rock_moss_set_01`) | real 2-10 cm stones |
| edge plants (3D, later) | `grass_medium_01`, `grass_medium_02`, `dandelion_01`, `celandine_01`, `shrub_sorrel_01`, `moss_01`, `dry_branches_medium_01` | small grass tufts, small flowers, twigs at the edge |

Download sizes must be checked before anything goes into `public/` (3060 load time and GPU memory). The 2K scans pack at `--size=2048`.

## Rules

- Lab only; live golden 0.000. Numbers go in `meadowSlopeTrail.ts` plus TUNING. No literals except 0, 1, 0.5 and pi.
- Colour: keep the warm path colour. Tint each new layer so its mean matches today's dirt mean (a config tint). Brightness, contrast and shading are free.
- No pop: stones and plants fade by distance. 30 fps floor at c1 on the 3060 (fps_gate on foot).
- Every run is `timeout 60` on the 3060. Sheets go in `bench/review/P2x_c1.png` (before | after, full size), plus `P2x_ref.png`: a c1 3x crop beside a ref A crop, local only.
- Commit each step, END TURN with the time.

## P2a: the scans plus BUMP SHADING (the user's "mostly important")

1. Fetch and pack `dry_ground_rocks`, `rocky_trail_02`, `gravelly_sand` and `leafy_grass` (normal, height, roughness, AO).
2. Path core: the albedo is a **height blend** of `trailDirt` and `trailGrit`. Grit fills where the dirt height is low, using a soft `smoothstep` over the height difference (the classic height-lerp). A slow fbm picks more grit at the worn centre and the edges.
3. **Bump shading ON in the core:** use the scan's normal map for the whole strip (replace the F3c flat normal with the scan normal, at `bump.gain` from config). Add the scan AO and roughness. Sun angle shows the relief; check it at c1 AND at the backlit b1 cam.
4. **Parallax:** a cheap parallax offset (or 4-8 step POM, near only, fading by distance) from the height map, so stones stand up as you walk.
5. Scale: pebbles 1-3 cm, stones up to about 5 cm; tile 1.5-2.5 m with the F3q hex grain, so nothing repeats.

**Pass:**
- In the c1 3x crop, the grit casts small shadows, the stones read as raised, and it reads like ref A, not a cake.
- Three tint/scale variants on the sheet; the user picks one.

## Techniques adopted from github.com/StarKnightt/foggy-pine-trail (MIT, user 18:30)

Credit it in the TUNING and docs rows. Read `src/world/ground.ts`, `src/scene/groundMaterials.ts` and `src/world/trail.ts` there before P2b and P2d.

- **The trail is a CUT, not a paint.** The tread is a flat bench (height sampled at the nearest CENTRELINE point, so it is level across its width). It has a dish and two ruts at ±13 cm (11-18 mm deep, fading in and out along the path). A **berm** of displaced soil piles just outside the tread.
- **Asymmetric edges:** the uphill edge is a cohesive lip 2-6 cm proud, with a shadow line under it; the downhill edge feathers away. Identical edges read as an extruded profile.
- **Suppress only the SMALL terms on the tread** (duff, cm roughness). The metre-scale relief stays, so the trail follows the slope.
- **Two surfaces blended by one weight** (tread surface vs meadow floor). The boundary is that weight plus the height-lerp, never a painted line.
- **Wetness from the height field:** low spots get darker and less rough from ONE mask, so colour and roughness never disagree.
- **Roots, sticks and stones as props on the margin**, each with its own undercut or hollow in the ground.
- **Prove every term is ON:** a dev switch per visual term (`&p2=nobump,noblend,...`) substitutes a constant into the SAME shader. Report the pixel difference per term; a term that changes 0 pixels is a bug. This is how F3 went in circles.
- **Pop and walk checks drive the REAL walker with real input** (their `tools/reel.mjs`), not an interpolated camera. Use this for the S0 pop detector.

## P2b: bumps in the GROUND (geometry)

- The worn centre is 3-6 cm lower than the edges, with a slight lip at the border. Do it as a height offset of the terrain under the trail (the existing `trailRelief`), with the CPU twin (walk height, ground.heightAt) updated together.
- Bake low-frequency ruts (`relief.rutM`) along the path from fbm.

**Pass:** at c1 and u1 the strip has visible relief and the walker follows it with no step.

## P2c: real stones

- Scatter the 3D stones on the dirt: denser at the edges, few in the centre, sunk 30-50 %, 2-10 cm, with shadows. Use the existing rock scatter kind with a trail mask.
- They fade in by distance (no pop).

## P2d: the BOUNDARY (the real problem)

1. Ground: over 20-40 cm the dirt blends into `trailEdge` (soil with grass bits) by HEIGHT, not by a line. The dirt fills the low parts first, so the edge is irregular at the cm scale and smooth at the m scale. Then the meadow ground continues.
2. Grass: short trodden shoulder (graze minFrac about 0.3, width about 0.45 m). Blades lean over the dirt (`bladeFrame.glsl` bend toward the path axis, `lean.k` about 0.6). A few tufts and real 3D small plants (`grass_medium_01`, `celandine_01`, `moss_01`) stand on the dirt near the edge; there are none in the core.
3. Tall grass and flowers start 0.3-0.6 m out.

**Pass:** at c1 and u1 no outline can be traced; the edge reads like ref A.

## P2a plumbing reality (executor, found before touching the table)

The four scans are in: `tools/fetch_assets.mjs` has pinned rows `trail_dirt`
(dry_ground_rocks), `trail_grit` (rocky_trail_02), `trail_gravel` (gravelly_sand),
`trail_edge` (leafy_grass); 2K maps downloaded, sha256-pinned, recorded in
`assets/LICENSES.md` and `assets/raw/manifest.json`. Measured mean albedo (sRGB ->
linear) and mean height: trail_dirt 0.302/0.175/0.078 h 0.364, trail_grit
0.245/0.149/0.084 h 0.432, trail_gravel 0.287/0.158/0.073 h 0.223, trail_edge
0.311/0.229/0.101 h 0.370. All four are warm (R > G > B), so the colour rule holds.

Adding them to `MATERIALS_V1` is not a data-only change, and it is not lab-only:

- `src/shaders/lib/groundTables.glsl:54` is `#define GROUND_LAYERS 8`, documented as
  the only literal layer count in the GLSL; `groundTables.test.ts` pins it to
  `MATERIAL_COUNT`, so the define must go 8 -> 12 with the rows.
- `terrainSharedTsl.ts` packs four layers per `vec4`, so each of the twelve table
  blocks grows from two `vec4` to three, and `public/materials/` must be re-packed
  (`npm run assets`, gitignored) or the loader throws on the manifest order.
- Every one of those tables is read per fragment by the ground rule and look path -
  on the LIVE page too. S1 measured the terrain pass as the top cost of the frame
  (11.06 ms with the lab on, 9.81 ms with it off, at the user's c1). Putting 50 %
  more layers through that path to serve a lab feature moves the number the user is
  complaining about.

Two routes, for the planner to pick:

- **A - widen the shared table** (what the brief says). Simplest code, and the new
  scans are then available to the whole world; the price is four extra layers on
  every ground fragment everywhere, live included.
- **B - a separate three-layer lab array** (`trailDirt`/`trailGrit`/`trailEdge`),
  bound and sampled only while the lab's trail style is armed. Live stays
  byte-identical by construction (golden 0.000 without arguing about it), and the
  cost is paid only on trail fragments inside the plot.

Recommendation: **B now**, A only if the user wants these scans outside the plot.
Note that the bump item - the user's "mostly important" - needs no new assets at
all: `trail.glsl` F3c deliberately left the walked core with a flat normal ("the
walked line keeps its clean dirt normal"), and the fix is a real normal map on the
strip, which route B hands us directly.

## What the ground under the path actually is (executor, measured before any knob)

`node tools/dbg_splat.mjs` (the CPU twin of the splat rule, real DEM, seed 7) asked
at 3 m and 6 m rings around the user's c1 pose (-1813.72, -4050.18), 48 points:

- every point answers **`grass_ground` 0.83-0.89**, with `rock` 0.05-0.09 and
  `gravel` 0.05-0.08; moisture 0.65-0.74, slope 15-17 degrees;
- **`dirt` never wins a point**, and `dirt` is not in the top three anywhere.

That is the twin WITHOUT the lab armed, and it is expected: the path's push is
`trailGain` (`src/config/materials.ts:221` dirt `3.0`, `:250` gravel `1.2`), which
reaches the shader as `uTrailGain` (`src/render/terrain/trailUniforms.ts:88`) and is
applied by the GPU rule only - the CPU twin does not model it. Two consequences:

1. The twin cannot be used to predict what the strip is made of; only a shot can.
2. Inside the armed strip dirt does win, so the strip does sample the `dirt` scan's
   normal map - which means the flat look is NOT "no normal map on the path".

What the relief actually depends on, from the source: `src/shaders/ground/
groundUniforms.glsl` sets `GROUND_NORMAL_FULL_M = 8.0`, `GROUND_NORMAL_FAR_M = 40.0`
and `GROUND_NORMAL_DETAIL = 0.6`, and `groundBlend.glsl:121-123` mixes the texture
detail into the normal by that ramp times `f.texFade`. So the walked strip has full
scan relief only in the first ~8 m and never more than 60 % of its texture normal
past 40 m; the rest of the strip at c1 is lit by the mesh slope. F3c separately
turned off the trail's own bump, because the speck finite difference jumped across
cell boundaries. That is why the far path reads flat: the relief that is left is
low-frequency, and everything the user has accepted so far (F3b's stone rim) is
colour, not normal.

Next measurement, cheap and decisive: `?dbg=20` is the `texFade` view
(`src/shaders/terrain/terrainDebug.glsl:81`), so one c1 still with the lab armed
prints exactly how much of the visible strip still has texture at all. That number
decides whether the fix is a relief term that survives distance, or the fade itself.

## The flat ground has a measured cause: the ground texture fades out (dbg=20 at c1)

One c1 still with the lab armed and `?dbg=20` (view 20 paints `lit = vec3(d.fade)`,
`terrainDebug.glsl:98`), measured over ground pixels only (grey pixels, channel
spread < 20, so the knee-high blades are excluded), `bench/golden/p2a_fade_c1/c1.png`
(local, `bench/golden/` is gitignored):

| screen rows | ground px | mean texFade | share with NO texture |
|---|---|---|---|
| 50-55 % (far) | 10 773 | 0.327 | 62.1 % |
| 55-60 % | 13 835 | 0.409 | 54.5 % |
| 60-65 % | 14 124 | 0.537 | 38.4 % |
| 65-70 % | 14 886 | 0.746 | 11.4 % |
| 70-75 % | 15 779 | 0.825 | 0.9 % |
| 75-100 % (near) | ~71 000 | 0.837-0.863 | ~1 % |

Whole ground area: mean texFade **0.738**, and **13.9 %** of it has no texture at
all. The near half of the frame is textured (0.83-0.86, ~1 % bare); from about row
65 % upward the ground falls to the stored mean, and that is exactly where the path
recedes up the hill at c1. So for most of its visible length the walked strip is
drawn from a flat mean colour with no scan albedo and no scan normal, and the
normal it does keep is capped at 60 % past 40 m. That, not the trail's own terms,
is why the path and the ground read as cake: the texture that carries the relief
stops before the path does.

Two honest consequences for P2a: a new dirt scan will not fix the far strip on its
own (it is not sampled there), and the relief the user has accepted so far - F3b's
stone rim - works precisely because it is a colour term that survives the fade.

---

## P2a step 1 (executor): the tread got a lit relief - the flat core is gone

The order named the cause: `trail.glsl:298` (F3c) gives the walked core a FLAT normal,
"so the path has no bump shading at all", and the user's words were "dont forget bump
shading in the dirt, this is mostly important".

Confirmed, with one correction that saved a rewrite: **the ordering is not the bug**.
`terrain.frag.glsl` runs `trailDirtLook` (line 132) BEFORE
`terrainLight(col, go.nrm, n, sr, sp.wet)` and hands `go.nrm` over `inout`, so a normal
edited inside the trail IS lit. The core was flat because the only bump term there is
`trailDampPebbles`'s gradient, which is (a) gated to the shoulder - `* margin`, and
`peb` gated by `(1.0 - edge)` - and (b) switched off outright: `pebbleBump: 0`.

### What was built (this item needs no new assets)

* New chunk `src/shaders/lib/trailBump.glsl` = what the tread is MADE of: the pebble
  bodies moved out of `lib/trail.glsl`, plus the new relief. `lib/trail.glsl` is the
  path's SHAPE (where the strip is, how wide, who gets killed); the surface lives here.
  It is included BEFORE `lib/trail.glsl` in `terrain.frag.glsl` and `grass.vert.glsl`,
  and forward-declares the noise it needs (`float trailNoise2(vec2 p);`) so the chunks
  can sit in that order.
* `trailBumpH(xz, s)` - two octaves of `trailNoise2` (value noise, quintic
  interpolation, 21 degree rotation): **smooth everywhere**, which is the whole point.
  F3f step 1 had to drop `pebbleBump` because its gradient was a finite difference of
  `trailSpeck`, a rotated CELL lattice whose value jumps across a boundary, and the
  step straddling a jump drew hard dark diagonals at the u1 2x crop. A smooth field has
  a slope at any step size, so no step can produce a discontinuity.
* `trailCoreBump(xz, cover, viewZ, nrm)` -
  `nrm = normalize(nrm - vec3(dhdx, 0, dhdz) * (gain * cover * fade) / e)` with
  `e = feature/10`, the same tip convention as `trailDampPebbles`. `cover` is the
  dirt's own `border`, so the relief ends where the dirt ends and never tips the ground
  under a blade. `fade` is 1 -> 0 across `bumpFadeNearM..FarM` of view depth: a 2 cm
  stone is under a pixel by 10 m, where it would only shimmer. `trailDirtLook` gained a
  `viewZ` argument (one caller).
* Numbers, all in `MEADOW_TRAIL_STYLE`: `bumpGainM 0.02`, `bumpScaleM 0.18`,
  `bumpFadeNearM 5`, `bumpFadeFarM 16`. Uniforms `uTrailBump` (vec4) and `uTrailBumpK`;
  `?tb=<k>` is the variant multiplier. All four are 0 and the multiplier 1 unless a
  composition arms them, and then the function returns on its first line - the shipped
  program draws what it drew before.

### Proof the term is ON (the rule in this doc: a term that changes 0 pixels is a bug)

One Chrome per variant, the lab plot at c1, only `&tb=` differing; diffed against the
`tb=0` plate at tolerance 2.

| variant | bump height | changed px | max | mean |
| --- | --- | --- | --- | --- |
| A | 1 cm | 2.204 % | 49 | 0.124 |
| B | 2 cm (the config value) | 3.266 % | 46 | 0.220 |
| C | 4 cm | 4.817 % | 128 | 0.489 |

Live field, same fresh build (b138): `terrain 0.000` and `worm 0.000` against `tint2`.
The strip stays unarmed outside the lab, as this doc's Rules require.

### The bug the proof caught

The first `?tb=` parse was `num('tb') > 0 ? num('tb') : 1`, so **`?tb=0` read as 1**:
the plate meant to prove the term off WAS the term, and the first "before|after" pair
compared identical pixels (0.000 %, max 14) - which is how it was noticed. Now
`p.has('tb') ? Math.max(0, num('tb')) : 1`, with a unit test pinning absent = 1,
`tb=0` = 0, `tb=2` = 2. Any knob that can switch a visual term off must tell "absent"
from "zero"; `num` answers 0 for both.

### Sheets (local, gitignored)

`bench/review/P2a_c1.png` - before (off) | after (B) at full size, c1.
`bench/review/P2a_variants_c1.png` - A | B | C at full size, the user picks one.
`bench/review/P2a_ref.png` - the c1 3x crop with the relief off, on, beside ref A.
The 3x crop is where the claim lives: off is one flat tone, on has hollows and raised
patches with a direction to the light. The reference still has coarser stones and a
harder edge to the sward - that is P2c (real stones) and P2d (the boundary), not here.

### What P2a still needs

The packed scans themselves (route B: a separate lab-only three-layer array, so the
live page's per-fragment cost does not move), the height blend of `trailDirt` +
`trailGrit`, the scan AO and roughness in the core, near-only parallax or 4-8 step POM,
the 1.5-2.5 m tile against the F3q hex grain, and the 1-3 cm pebble / 5 cm stone scale
check. This step shipped the one term the user named first, alone, so the sheet shows
what relief alone is worth.

## P2a-R (planner 21:20): the tread is a SCANNED ground, not a painted one

The order was the memory rule made flesh: **no procedural noise stacks**, and the dirt
surface must come from the scanned layers **through the normal splat/material path**.

What went in. `MATERIAL_VARIANTS_V1` gained `trail_dirt` (Poly Haven `dry_ground_rocks`)
under `dirt` and `trail_grit` (`rocky_trail_02`) under `gravel` - the two rows the path's
dirt and pebble rules already win by `trailGain`. They are packed LAST and excluded from
`variantTable()` by `TRAIL_SCAN_ASSETS`, so **no live layer's scan count moved**: `uMatVar`
is what it was, and the open world is byte-identical. The strip reaches those slices
through one new member of the ground uniform block, `uMatTrailScan` = (slice, minimum
strip cover) per rule layer, written by `applyTrailUniforms` from
`MEADOW_TRAIL_STYLE.trailScans` and read by `groundSlice` in
`shaders/ground/groundLayers.glsl`: where `gTrail.edge` clears the cover, the cell samples
the scanned slice with the same hex frame, mip chain, normal, roughness, AO and hue pivot
as every other ground in the world. That is the foggy-pine-trail shape - two surfaces, one
weight - instead of a decal.

What came out. `trailProceduralDetail` (new, `shaders/lib/trail.glsl`) now holds the
compaction grain, the grit specks and the pebble bodies, each behind its own gain, so a
composition that zeroes them pays nothing; the lab composition zeroes `mottle`, `grit`,
`pebbleGain`, `pebbleDark` and `bumpGainM`, which retires the P2a-1 procedural relief too -
a smooth value-noise bump over a scanned normal map is exactly the stack the rule names.
The soil colour, the border, the centre line and the ruts stayed, as ordered.

The fill was the real bug. `col = mix(col, uTrailSoil, walked)` with `walked` saturated
across the tread painted the new surface out: the c1 crop at `soilMix` 1 was flat sand.
`soilMix` (-> `uTrailSoilK`) is now the weight, measured at c1: 0.3 read the grain but took
the brightness with it (tread val 0.559 against the reference's 0.878), 0.5 holds the
colour (hue 36.0 -> 37.4 deg, ref A 34.0; val 0.773) and still shows the scan. Hue frozen,
brightness moved - docs/R1_GRASS.md.

Numbers, one measurement each, c1 on the 3060, one sitting: lab GPU main **24.18 ms**
(from the 30 ms the planner measured at c1) at 31.7 fps, play **13.90 ms** at 48.6 fps.
Live golden on the fresh build: terrain **0.000 %**, worm **0.000 %**. Sheets:
`bench/review/P2aR_c1.png` (full-size pair), `P2aR_scan_c1.png` (the 3x crop, before over
after), `P2aR_vsref_c1.png` (that crop beside ref A).

Open, for the next step. (1) The scan's **stones do not read** at the standing cam's
8-15 m: the trail slices inherit their rule layer's `tileM` of 2 m, so the grit is one
texel wide by then - a per-slice tile (or a tighter one for the strip) is the lever, and
it belongs with P2c's real 3D stones. (2) The **dev switch per visual term**
(`&p2=nobump,noblend,...`) is still owed, so each term is proven to move pixels; this step
proved it the slow way, by turning terms off in config and reading the crop. (3) The lab's
remaining ~10 ms over play is grass and flower pixels, not the path - the planner owns it.
