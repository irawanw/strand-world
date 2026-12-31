/* waterShore.ts - everything between the waterline and the first real ground:
 * the bands the TERRAIN paints, the breaker train that replaces the swell, the
 * bake those fields come from, and the whole-world depth the wave damp reads.
 * Purpose: these are shore numbers, so they live with the sea: `terrain.frag`
 * reads them through the shared uniform bag `U`, which
 * `render/water/waterSurface.ts` writes from here every frame (one writer).
 * Units: metres, seconds. `hAbove` below always means `vWorld.y - seaLevelM`.
 * The vertex half of the shore clamp lives in `terrain.vert` and reads no knob:
 * it pulls a coarse node that stands above the water while its true height is
 * under it back to that true height, which needs no number.
 * How to change safely: the shore bake is a worker job
 * (`render/water/shoreMap.ts` + `workers/`); `extentM`/`rebakeM` pairs must keep
 * the window ahead of the camera, or a set appears out of nowhere. */

export interface ShoreTuning {
  /** SAND: `w = (1 - smoothstep(sandFootM, sandTopM, hAbove + jitter)) *
   * (1 - smoothstep(slopeFoot, slopeTop, 1 - n.y))`. Both terms are needed: without
   * the slope term a 40 m sea cliff gets a sand face. */
  sandFootM: number;
  sandTopM: number;
  /** How far the macro field may move the upper edge, macro-jittered, metres: the
   * front must be a ragged line, not a contour of the height function
   * (TERRAIN_GUIDE I4). */
  sandEdgeJitterM: number;
  /** GROUND-V2 (user: "pls no oak on beach, beach must be sand"): inland width of the
   * sand band measured by the shore bake's signed distance to the coast, metres. The
   * old height-only band was 4-6 m tall, which on a gentle shore is only metres wide,
   * so grass and an oak reached the swash. Both systems read this one width: the
   * terrain paint (`uSandWidth`) and the CPU setback (`shoreSetbackDistM`). */
  sandWidthM: number;
  /** Width of the smooth fade at the outer edge of `sandWidthM`, metres: no hard
   * sand/grass contour (R9). */
  sandWidthFadeM: number;
  /** GROUND-V2: a candidate is on the beach when the centre or any of the 8 samples
   * on the `shoreSetbackDistM` circle is below `seaLevelM + beachSampleFootM`, metres. */
  beachSampleFootM: number;
  /** The slope band the beach stops on. slope = 1 - n.y, so 0.30 is 45 deg. */
  slopeFoot: number;
  slopeTop: number;
  /** The CAPILLARY FRINGE: the strip of sand standing in the sea film that stays damp
   * between bores, `damp = 1 - smoothstep(0.35 w, w * (0.55 + 0.9 * noise), hAbove)`.
   * Kept from the first shore pass, dropped its sine and lowered to 0.15 m: on the
   * shot coast the ground rises 6 cm per metre, so 0.6 m is 16 m of beach and the
   * whole foreground goes uniformly dark (the swash probe showed wet = 1 everywhere).
   * 0.15 m is 2.5 m of sand. The WIDE wet zone is `swash()`'s own wetness in
   * shaders/lib/shore.glsl, which reaches the run-up height and then dries, so it
   * travels with the sets instead of drawing a fixed stripe. */
  wetDepthM: number;
  /** Albedo multiplier under a wet or filmed surface (wet sand is darker: a flat wet
   * sheet mirrors the sky instead of bouncing the ground) and the roughness it falls to,
   * which is where the small wet specular comes from. */
  wetAlbedo: number;
  wetRough: number;
  /** Roughness of the moving film itself, below `wetRough`: sand with a sheet of water
   * still running over it mirrors the sky much closer to the way the sea does. */
  filmRough: number;
  /** Gain on the SKY reflection a filmed or damp surface gets (`skySpec` in
   * shaders/lib/lighting.glsl). The reference renderer gets wet sand's mirror free
   * from its environment map; there is no SSR here, so without this term "wet" is
   * only an albedo darkening and the damp band reads as a black hole from a grazing
   * eye. 0 turns it off. */
  wetSheen: number;
  /** FOAM on the swash's leading edge: the white mix (0..1), and the height above the
   * waterline where it stops (metres) - past that a real beach is dry. */
  foamStrength: number;
  foamMaxM: number;
  /** Vegetation gate: grass, moss tufts and rocks are multiplied by
   * `smoothstep(vegFootM, vegTopM, groundY - seaLevelM)`, so nothing stands in the sand. */
  vegFootM: number;
  vegTopM: number;
  /** The SAND-RULE gate: `g = 1 - smoothstep(sandGateFoot, sandGateTop, sandWeight)`,
   * where `sandWeight` is the sand layer's share of the CPU splat. terrain.frag gates
   * the PAINTED beach with the same smoothstep (uniform `uSandGate`) and
   * world/scatter/grass.ts multiplies the grass/moss density by the same pair, so the
   * painted sand, the wet band and the vegetation end on ONE line. It is not the
   * altitude ramp above: on a flat coastal terrace the splat's sand reaches 2-3 m up
   * a slope, where an altitude contour lets grass stand in the middle of the beach. */
  sandGateFoot: number;
  sandGateTop: number;
  /** How far the beach colour goes to its own luma, 0..1: the scan's mean is a
   * saturated brown, a real beach is bleached quartz and shell. Applied in
   * terrain.frag to the sand band only. */
  sandDesat: number;
  /** Shore clamp (terrain.vert): within this band above the waterline the DRAWN
   * height may never stand above the TRUE height of that vertex, because the LOD
   * error of a few decimetres is what floats a flat sand plate into the shallows.
   * Metres above sea level; the rule fades out at `lodClampToM`. */
  lodClampFromM: number;
  lodClampToM: number;
}

/** The shore wave train: the two Gerstner-ish breakers lib/shore.glsl marches on
 * the travel-time field, and the swash they leave on the sand. These are NOT the
 * FFT sea: the cascades carry the open-ocean energy, this is what a swell becomes
 * after it has felt the bottom. `uShoreWave` in the shaders. */
export interface ShoreWaveTuning {
  /** Deep-water amplitude of the main train, metres. The second train is 0.45 of it at
   * 0.61 of the wavelength (the reference's pair), and both are capped by the breaking
   * limit `0.42 * depth + 0.14` before they reach the surface. */
  amplitudeM: number;
  /** Crest-to-crest distance of the main train, metres. The sets a beach shows are
   * long: 30 m is a 7 s swell, which is what the swash period then follows. */
  wavelengthM: number;
  /** Phase-speed multiplier: 1 = pure deep-water dispersion (the reference's value),
   * less slows the trains without touching their height. */
  speed: number;
  /** Gerstner steepness: the horizontal push per unit of amplitude, which is what makes
   * a crest pitch forward as it breaks. lib/shore.glsl caps the total compression at
   * 0.85 of the Jacobian, so this cannot fold the surface. */
  steepness: number;
}

/** The shore bake: the window `third_party/ultra-water/ShoreMap.ts` turns into
 * the (height, sdf, dsdf) and (tau, dir, shoal) float4 fields. */
export interface ShoreMapTuning {
  /** Texel edge of the square window. 512 keeps the whole bake (EDT + 4-order sweeps +
   * ray-tube march) near 0.3-1 s of worker CPU; 256 halves it and rounds the fronts to
   * 8 m, which is visible on a headland. */
  texelN: number;
  /** Window edge length, metres. Must reach past the 180 m `env` gate in every
   * direction, or a set that has not entered the window yet appears out of nowhere. */
  extentM: number;
  /** Camera move (m) past the baked centre that re-bakes. The cost is a second bake
   * job, and the fade below hides the jump. */
  rebakeM: number;
  /** Cross-fade time, seconds: the new bake is blended over the old one by
   * `uShoreFade`, because the window jumps by `rebakeM` metres and the surf zone would
   * jump with it. */
  fadeS: number;
  /** Skip the bake entirely while the window holds no land shallower than this depth,
   * metres (negative = below the sea line): over open sea there is nothing to break,
   * and the travel-time sweeps are the expensive part of a fast camera's frame budget. */
  coastDepthM: number;
}

/** The whole-world depth map: one float per texel over the WHOLE world, baked
 * once at boot, so `cascadeDamp` knows about a coast 1-3 km out that the
 * camera-following window has no data for. */
export interface WorldDepthTuning {
  /** Texel edge over `LOD_V1.worldSizeM`: 512 is one height evaluation per texel
   * (~262 k of them, ~200 ms in a worker at boot) for a 32 m cell, which is far finer
   * than the 600 m swell the map only has to damp. */
  texelN: number;
  /** Edge length, metres: the world. Not a knob - it must equal the quadtree root. */
  extentM: number;
}
