/* terrain/terrainShore.glsl - the beach, painted on the ground (the sea is a
 * flat transparent sheet and cannot paint the land).
 *
 *   sand   flat ground from the waterline to uShoreA.y m up; the top edge moves
 *          +-uShoreC.z m with the macro field (a ragged front, not a height
 *          contour), the slope term keeps sea cliffs out, and it is gated by the
 *          splat's own sand share. Colour = the sand layer's stored mean, part
 *          desaturated, times the pixel's own grain (no extra fetch or tiling).
 *   swash  lib/shore.glsl: the same travel-time field the sea displaces with
 *          gives film thickness, leading-edge foam and wetness - one wave.
 *   damp   a narrow ragged strip above the waterline (works with no shore bake).
 * Nothing below -0.3 m is painted: the submerged bed keeps its splat colour and
 * the sea's absorption tints it (a pale film there showed as white squares).
 * Writes col and sr; returns the masks (lighting and debug view 9 read them). */

struct ShorePaint {
  vec3 sw;     // swash(): (film m, foam, wetness)
  float sand;  // sand mask
  float film;  // moving water sheet
  float wet;   // max(damp, swash wetness, film)
  float foam;  // leading-edge foam
};

/** Sand band: colour and mask. */
float terrainSand(float slope, float sandW, float hAbove, float under, float sdfToCoast, inout vec3 col) {
  // GROUND-V2 ("beach must be sand"): the old height-only band is only a few metres
  // wide on a gentle shore, so the splat gate and the height contour let grass and
  // oaks reach the swash. The shore bake's signed distance to the coast (sdf < 0 on
  // land, > 0 offshore, 1e4 outside the camera window) gives a width in METRES;
  // the window's own edge weight already fades |sdf| to 1e4, so this band fades out
  // with the window instead of drawing a line.
  float sdfSand = 1.0 - smoothstep(uSandWidth.x - uSandWidth.y, uSandWidth.x, abs(sdfToCoast));
  float heightSand =
    (1.0 - smoothstep(uShoreA.x, uShoreA.y, hAbove + uShoreC.z * groundMacroCalc(vWorld.xz).x)) *
    (1.0 - smoothstep(uShoreA.z, uShoreA.w, slope)) *
    smoothstep(uSandGate.x, uSandGate.y, sandW);
  float sand = max(heightSand, sdfSand * (1.0 - smoothstep(uShoreA.z, uShoreA.w, slope)));
  float luma = max(dot(col, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  int sandLayer = int(uSandLayer);
  vec3 sandCol = uMatAvgCol[sandLayer].rgb * uMatTint[sandLayer];
  sandCol = mix(sandCol, vec3(dot(sandCol, vec3(0.2126, 0.7152, 0.0722))), uSandDesat);
  // S3: the pixel's own grain may only TINT the sand (20 %); multiplying the sand
  // colour by the full grass albedo ratio (the old 100 %) turned a green splat's
  // luma-normalised hue into green sand on the whole apron.
  const float SAND_GRAIN = 0.2;
  if (!OFFB(16)) col = mix(col, sandCol * mix(vec3(1.0), clamp(col / luma, 0.55, 1.8), SAND_GRAIN), sand * under);
  return sand;
}

ShorePaint terrainShorePaint(float slope, float sandW, inout vec3 col, inout vec2 sr) {
  ShorePaint sp;
  float hAbove = vWorld.y - uSeaLevel;
  // a smoothstep: the mesh's cm relief crosses the sea line over and over, and a
  // step switched the paint off in short dashes along the waterline
  float under = smoothstep(-0.3, -0.05, hAbove);
  // One shore fetch feeds BOTH the sand band's sdf and the swash (GROUND-V2).
  vec4 sh = shoreSample(vWorld.xz);
  sp.sand = terrainSand(slope, sandW, hAbove, under, sh.y, col);
  sp.sw = swashWithShore(vWorld.xz, hAbove, sh);
  sp.film = smoothstep(0.0, 0.015, sp.sw.x) * under; // 1.5 cm reads as a sheet
  float dampTop = uShoreB.x * (0.55 + 0.9 * shoreNoise(vWorld.xz * 0.55));
  float damp = (1.0 - smoothstep(0.35 * uShoreB.x, dampTop, hAbove)) * under;
  sp.wet = max(damp, max(sp.sw.z, sp.film));
  if (!OFFB(32)) col *= mix(1.0, uShoreB.y, sp.wet);
  if (!OFFB(32)) col = mix(col, col * vec3(0.8, 0.88, 0.92), sp.film);
  sp.foam = uShoreC.x * sp.sw.y * sp.sand * smoothstep(-0.05, 0.02, hAbove) *
    (1.0 - smoothstep(0.6 * uShoreC.y, uShoreC.y, hAbove));
  if (!OFFB(32)) col = mix(col, vec3(0.92, 0.94, 0.95), sp.foam);
  // wet mirrors the sky, a moving film harder; dry sand is matte, little AO
  sr.x = mix(sr.x, uShoreB.z, sp.wet);
  sr.x = mix(sr.x, uShoreB.w, sp.film);
  sr.x = mix(sr.x, 0.92, sp.sand * (1.0 - sp.wet));
  sr.y = mix(sr.y, 0.9, sp.sand);
  return sp;
}

/** Strata banding on bare rock: the CPU strata transform (world/height/
 * strata.ts strataCoord) evaluated analytically, so a band sits on the riser
 * the mesh drew. Soil and litter hide the bedding (slope-gated). */
void terrainStrata(float slope, inout vec3 col) {
  float tt = (vWorld.y + uStrata2.x * vWorld.x + uStrata2.y * vWorld.z) / uStrata.x +
             uStrata3.x * sin(6.283185307179586 * vWorld.x / uStrata3.y);
  float center = 0.5 + uStrata2.z * sin(6.283185307179586 * tt / uStrata2.w);
  float phase = fract(tt);
  float band = 1.0 - uStrata.y * (1.0 - smoothstep(center - 0.15, center + 0.15, phase));
  if (!OFFB(64)) col *= mix(1.0, band, smoothstep(uRockSlope.x, uRockSlope.y, slope));
}
