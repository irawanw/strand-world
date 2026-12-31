/* ground/groundDetail.glsl - stage 3 of groundShade: the scales a tile cannot
 * carry, all pure functions of world XZ (they cannot seam at tile/LOD borders).
 *   groundMicro  procedural cm grain (luminance + a 2 cm bump) inside uMicro.w;
 *                value noise on a uHexB.z metre lattice has no motif to repeat
 *   groundBiome  the ~30 m warm/cool drift of one material (uBiome)
 *   groundMacroTerms  the 50-300 m brightness swing and the dry/wet hue shift
 *                from lib/macro.glsl, plus fwidth-limited 8 m..1 m fine grain
 *                (each octave fades out below ~3 px, so it never aliases).
 *                The grass palette reads the SAME macro field, so blades and
 *                ground change colour together. */

void groundMicro(GroundIn gi, inout GroundOut go) {
  float microFade = 1.0 - smoothstep(uMicro.z, max(uMicro.w, uMicro.z + 1.0), gi.viewZ);
  if (microFade > 0.02 && !OFFB(4)) {
    vec2 xz = gi.world.xz;
    float lat = max(uHexB.z, 0.05);
    float e = lat * 0.5;
    float g1 = gNoise(xz / lat);
    float g2 = gNoise(xz / (lat * 0.32) + 31.7);
    go.albedo *= 1.0 + uMicro.x * ((g1 * 0.65 + g2 * 0.35) - 0.5) * 2.0 * microFade;
    // the bump is the noise's central difference over half a lattice cell
    float gx = gNoise((xz + vec2(e, 0.0)) / lat) - gNoise((xz - vec2(e, 0.0)) / lat);
    float gz = gNoise((xz + vec2(0.0, e)) / lat) - gNoise((xz - vec2(0.0, e)) / lat);
    vec2 tilt = vec2(gx, gz) * (MICRO_BUMP_M / (2.0 * e));
    go.nrm = normalize(mix(go.nrm, normalize(vec3(tilt.x, 1.0, tilt.y)), uMicro.y * microFade));
  }
}

void groundBiome(GroundIn gi, inout GroundOut go) {
  float bio = biomeShift(gi.world.xz, uBiome.yz);
  go.albedo *= mix(
    vec3(1.0 - uBiome.x, 1.0 - uBiome.x * 0.85, 1.0 + uBiome.x * 0.8),
    vec3(1.0 + uBiome.x, 1.0 - uBiome.x * 0.35, 1.0 - uBiome.x * 0.7),
    bio);
}

/** Fine grain octaves: 8 m down to 1 m, each faded by its pixel footprint. */
float groundFineGrain(GroundIn gi, vec4 m) {
  float px = max(fwidth(gi.world.x) + fwidth(gi.world.z), 1e-4);
  vec2 g = gi.world.xz / 8.0 + m.zw * 0.8;
  float wl = 8.0;
  float fine = 0.0;
  if (!gi.noFineGrain) {
    for (int o = 0; o < 4; o++) {
      float keep = 1.0 - smoothstep(wl * 0.12, wl * 0.3, px);
      // wl shrinks x0.49 per octave, so keep only falls: once it is 0 the
      // remaining octaves add exactly 0.0 - skip their gNoise (far ground
      // pixels ran 4 noise calls for a zero result; byte-identical).
      if (keep <= 0.0) break;
      fine += (gNoise(g) - 0.5) * keep * (o == 0 ? 1.0 : 0.8);
      g = mat2(1.7, 1.1, -1.1, 1.7) * g + 9.1;
      wl *= 0.49;
    }
  }
  return fine;
}

void groundMacroTerms(GroundIn gi, GroundFades f, vec4 m, inout GroundOut go) {
  if (uMacro.x > 0.0) {
    float fine = groundFineGrain(gi, m);
    if (!gi.noMacroBlock) {
      go.albedo *= 1.0 + uMacro.x * 1.4 * fine * (1.0 - f.texFade * 0.7);
      go.albedo *= 1.0 + uMacro.x * 2.2 * m.x;
      go.albedo *= vec3(1.0 + m.y * 0.35, 1.0 + m.y * 0.18, 1.0 - m.y * 0.3);
    }
  }
}

/** Grassy far slopes: an anisotropic streak normal (6 m downhill x 0.8 m
 * across) so the hill catches light in long soft bands, and a faint yellow
 * sheen. Only on grass ground (gd) and only where the tile has blurred (farMix). */
void groundFarStreaks(GroundIn gi, GroundFades f, float gd, inout GroundOut go) {
  if (gd > 0.02 && f.farMix > 0.02) {
    vec2 down = length(go.nrm.xz) > 1e-3 ? normalize(go.nrm.xz) : vec2(1.0, 0.0);
    vec2 perp = vec2(-down.y, down.x);
    float s = dot(gi.world.xz, down);
    float t = dot(gi.world.xz, perp);
    float e = 0.4;
    float dT = gNoise(vec2((t + e) / 0.8, s / 6.0)) - gNoise(vec2((t - e) / 0.8, s / 6.0));
    vec2 tilt = perp * (dT * (0.05 / (2.0 * e)));
    go.nrm = normalize(mix(go.nrm, normalize(go.nrm + vec3(tilt.x, 0.0, tilt.y)), gd * f.farMix * 0.8));
    go.albedo *= mix(vec3(1.0), vec3(1.06, 1.04, 0.86), gd * f.farMix * 0.5);
  }
}

/** Where the tile is sub-pixel, pull the colour toward its own luminance, so
 * the distance reads as one surface instead of coloured noise. */
void groundFarDesat(GroundFades f, inout GroundOut go) {
  float lum = dot(go.albedo, vec3(0.2126, 0.7152, 0.0722));
  go.albedo = mix(go.albedo, vec3(lum), uGroundC.y * f.farMix);
}
