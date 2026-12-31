# G5: dense meadow grass like ref 01, and cheap (planner guideline, 11-03)

User, 11-03:

> "the dense grass near player seems missing now or you removed it? I was asking to remove the
> circle loading style that is noticeable by the player, not to remove the dense fluffy grass"

> "this is reference for our grass, should be dense like this... see also the colour and the form...
> do research to make this dense but stay cheap" (`reference/fab_mountain_meadow_01.jpg`)

## 0. Where we are (measured by the planner on the 3060, 11-03 evening)

- NEAR-X2 (e8d2dfb) switched the near lattice OFF, so the "torch circle" went away and the dense
  near grass went with it. On `hill_near`, lattice ON vs OFF is the difference between fluffy and
  bare (`bench/shots/2026-11-03_b3_hn_on` vs `_off`). The user wants the ON look without the circle.
- **Why the circle exists.** The lattice is a SECOND population with its own look:
  - It skips the ground-atlas colour pull: `grass.vert.glsl` `#ifdef NEAR` soil = fixed turf, not
    `b.rgb`.
  - It has its own height/fan form (3 fans, 15-35 cm).
  - It adds ~756 slots/m^2 on top of the field inside a 4.5 m window.
  So the window is a different SHADE than the field around it, and that shade is not even stable:
  - Planner radial-band luminance, lattice ON minus OFF: +4 at the user's cam
    (`-2037.9,-4049.2,94.8,2.0475,-0.35,8.40`), but -5 on `hill_near`.
  - Because the sign flips by location, a constant albedo multiplier cannot hide it (tried
    0.7/0.85/1.0; rejected).
  - **The fix is to have ONE population, not to tint the second one.**
- Budget: the user measured **28 fps** (gpu 25.9 ms + sea 4.0) at
  `?cam=-2037.9,-4049.2,94.8,2.0475,-0.0550,8.40`, 2552x962. The goal is 40 fps p50. So "dense"
  must come mostly from blade FORM, ground and shading, not from more blades. NEAR-X2 measured
  2x world blades = +3.45 ms: we cannot buy density with count.

## 1. Read the reference (ref 01, bottom third) before coding

- **No ground is visible** anywhere in the near 0-6 m. At grazing angles the tall blades occlude
  everything behind them.
- **Blades are LONG and WIDE:** 40-70 cm tall, 1.0-2.5 cm wide at the base, tapering to a point,
  arching over in the top third, with many lying diagonally. Ours are 12-60 cm and 0.8-1.6 cm.
- **Clumped tussocks:** each clump is ~20-60 blades fanning out from one base, 30-50 cm across.
  Clumps overlap, so the sward reads as soft mounds with dark seams between them.
- **Colour:**
  - Fresh saturated green body. Sample it from the ref: sRGB ~(70-110, 120-160, 30-60), G/R ~1.5-1.8.
  - Bright yellow-green tips and highlights where the sun hits: sRGB ~(170-200, 200-220, 90-120).
  - Very dark green-black in the interior: sRGB ~(20-35, 35-55, 15-25).
  - That 3-level value structure (dark interior, mid body, lit tips) IS the "fluffy" look.
- **Light:** backlit blades glow (translucency). Lit tops, dark bottoms. Soft, not noisy.

## 2. What shipped games do (research summary)

- **Ghost of Tsushima** (Sucker Punch, GDC 2021, "Procedural Grass in Ghost of Tsushima"):
  - Individual GPU-generated blades. Clumps come from a Voronoi field, and each clump drives
    height, colour and facing.
  - Blades seen edge-on are WIDENED in view space, so the coverage stays constant at any view angle.
  - Blades bend with their height. LOD drops vertices per blade with distance.
  - Ground and grass colours are authored to match, so gaps never read as soil.
- **Hybrid near/far** (common WebGL practice): real instanced blades in a near ring that THIN
  and SHORTEN toward the ring edge, then alpha clump cards / ground colour out to the fog.
  - Blades and cards must share ONE lighting function, so the handover is invisible.
  - Blade lattices snap to world cells, so nothing shimmers as the camera moves.
- **The cheap levers, in order of value per ms:**
  1. Taller and wider blades: coverage grows with height x width, and cost does not.
  2. Ground under the grass painted as the dark interior of the sward, so the gaps read as depth,
     not soil.
  3. View-space widening.
  4. Value structure (root AO, tip highlight, translucency).
  5. Only then, more blades.

Sources: [GDC Vault, Procedural Grass in Ghost of Tsushima](https://gdcvault.com/play/1027214/Advanced-Graphics-Summit-Procedural-Grass),
[GodotGrass (GoT reimplementation)](https://github.com/2Retr0/GodotGrass),
[Unity-Grass (GoT-style)](https://cainrademan.github.io/Unity-Grass/),
[Codrops: fluffiest grass with three.js](https://tympanus.net/codrops/2025/02/04/how-to-make-the-fluffiest-grass-with-three-js/),
[phaser grass-3d hybrid notes](https://phaser.io/packs/grass-3d).

## 3. The plan: one population, dense by form (steps S1-S6, report after each)

### S1. Kill the second population
- Keep `nearWindow.enabled = false`. Do not tint it. It stays off for good unless S1-S5 fail.
- Baseline shots + numbers (one still each, 2560x1080):
  - `hill_near` and `walk_path` poses;
  - USER cam `-2037.9,-4049.2,94.8,2.0475,-0.0550,8.40`;
  - DOWN cam `-2037.9,-4049.2,94.8,2.0475,-0.65,8.40`.
- Record `node tools/near_stats.mjs` (FOL, GR, LUMA, BARE) and GPU ms for each.

### S2. Blade form toward ref 01 (the biggest, cheapest win)
- `config/grass.ts` grass kind:
  - heights `heightMinM 0.12 -> 0.25`, `heightMaxM 0.6 -> 0.75`, with a per-clump spread so clumps
    differ (`uClumpRange`);
  - widths `widthMinM 0.008 -> 0.012`, `widthMaxM 0.016 -> 0.024`;
  - the carpet population: `carpetWidth` up ~1.3x.
  - Tune against BARE: wider blades read as straps if overdone, so check the C45-style close crop.
- Bend: the top third arches over (the existing curve form). A share of ~30% of the tussock
  blades lean 35-60 deg off vertical, so blades CROSS each other the way they do in ref 01.
- Keep the per-pixel minimum width (`minPxWidth`) and the view-facing yaw. Check that the
  GoT-style view-space widening is actually on for edge-on blades: it is the coverage lever at the
  user's near-horizontal pitch.
- Expect the GPU to stay flat (same blade count). Report the delta.

### S3. Ground = the sward's dark interior
- `lib/ground.glsl`: under grass (the grass splat weight), the ground albedo should be the DARK
  interior green, sRGB ~(25-40, 45-65, 15-25), not the lighter turf / scan soil. Use luminance-only
  detail as now, plus a fine blade-streak pattern: anisotropic noise stretched along the slope,
  1-3 cm.
- This makes every remaining gap read as depth between blades. It is the single most effective
  "no ground visible" trick, and it costs nothing.
- Gate: DOWN cam BARE <= 0.03 (record the baseline in S1).

### S4. Value structure (the "fluffy")
- `grass.vert/frag`:
  - Root-to-tip gradient: the root at ~0.35 of the body value, mid 1.0, tip highlight to the
    yellow-green tip colour on SUN-FACING blades only (`dot(n, L)` weighted). This gives a dark
    interior, a lit crown and no flat look.
  - Translucency: the existing back-lit term, tip-weighted; check it fires when looking toward
    the sun.
  - Clump AO: blades near a clump centre are darker at the root (the existing `uTuftRootDark`;
    make sure the carpet gets it too).
- Colour gate: in the hill_near near band, sample body/tip/interior and compare with the section 1
  ranges. Report sRGB and G/R per band.

### S5. Density handover with no circle (only if S2-S4 still show ground near the feet)
- If more blades are needed, add them to the SAME world population: tier 0 `blades` up, with the
  share curve `(r0/d)^2` continuous. No camera-centred window.
- Every added blade must use the SAME form/colour/clump functions, so a density gradient is only a
  gradient.
- The dissolve is per-blade hash plus a height shrink over >= 3 m (the no-pop rule). Never a step.
- Circle gate (the new hard check): radial-band luminance and G/R in the 2-8 m bands, looking
  down 20-35 deg at three spots (hill_near, USER cam, walk_path). Neighbouring bands may not differ
  by more than 2% in luma or 0.03 in G/R beyond what the terrain itself does. Measure "the terrain
  itself" with grass off (`?blades=0`).

### S6. Cost and walk check
- GPU budget: walk_path and the USER cam each <= +0.5 ms vs S1. Report fps at the USER cam.
- A walking pan (`--pan`, 6 frames) on hill_near: no pop, no ring.

## 4. Report format (every step)
- A 3-panel crop strip: ref 01 bottom third | hill_near | USER cam, at native resolution crops,
  plus the DOWN cam.
- The near_stats line, GPU ms, the colour samples, and the circle-gate table from S5 onward.
- No commit until the planner accepts. One still per shot. Run `node tools/glsl_check.mjs` before
  every 3060 run.

## 5. Order vs the flowers
Finish the C1-v2 step you are in, then do G5 S1-S6, then resume C1-v2 (`docs/C1V2_FLOWERS.md`).
The flowers sit IN this grass, so the grass comes first.
