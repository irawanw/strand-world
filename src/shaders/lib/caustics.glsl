// caustics.glsl - the seabed's light net: the READ half of the caustic field that
// render/water/caustics.ts writes (port of ultra-water's src/water/Caustics.js
// CAUSTICS_GLSL, MIT - see THIRD_PARTY_NOTICES.md).
// Purpose: `waveCaustic(entryXZ, depth, lod)` returns the multiplier for the DIRECT SUN
// at a shaded point - mean 1.0, bright lines where the wave focused the ray, dark where
// it defocused. It is a texture lookup, not a simulation: the pass splatted three slice
// depths (1.5 m in R, 4 m and 10 m in RG) from the 12 m cascade, tiled every 12 m.
// Uniforms (declared by the caller, which owns their values):
//   uCaustics     - near slice (1.5 m), R16F 512^2, RepeatWrapping, mipmapped
//   uCausticsDeep - 4 m in .r and 10 m in .g, RG16F 256^2, same tiling
// Varyings: none. Spaces: entryXZ is WORLD xz (metres) of the point where the flat-water
// refracted sun ray through the shaded point crosses the sea surface:
//   entryXZ = P.xz + rs.xz * (depth / rs.y),  rs = refract(-sunDir, up, 1/1.33)
//   (rs.y is negative, so `depth / rs.y` is the NEGATIVE ray distance that walks from
//    the shaded point back UP to the surface - the entry point, not the exit.)
// Invariants: depth <= 0 returns 1.0 (nothing above you but air), and the near slice
// fades in over its own depth so a bone-dry shoreline does not get a net painted on it;
// the field is mean 1, so multiplying the sun by it conserves the scene's brightness.
// How to change safely: the constants below are the pass's own numbers (512 texels over
// a 12 m tile; slices 1.5/4/10 m). Change them in caustics.ts FIRST - the two sides are
// read-only/tunable pairs and no test catches a mismatch except that the net goes grey.
const float CAUSTIC_TEXELS_PER_M = 42.6666667;   // 512 / 12
const float CAUSTIC_UV_PER_M = 0.0833333333;     // 1 / 12
const float CAUSTIC_D0 = 1.50000000;             // the near slice, m
const float CAUSTIC_D1 = 4.00000000;
const float CAUSTIC_D2 = 10.0000000;

// lod: extra mip blur in near texels, e.g. log2(footprint (m) * CAUSTIC_TEXELS_PER_M).
float waveCaustic(vec2 entryXZ, float depth, float lod) {
  vec2 uv = entryXZ * CAUSTIC_UV_PER_M;
  float v = textureLod(uCaustics, uv, lod).r;
  if (depth > CAUSTIC_D0) {
    // deep texels are 2x the near ones; past the deepest slice keep it, one mip blurrier
    // per doubling of depth
    vec2 d = textureLod(uCausticsDeep, uv, max(lod - 1.0, 0.0) + log2(max(depth / CAUSTIC_D2, 1.0))).rg;
    v = depth < CAUSTIC_D1 ? mix(v, d.r, (depth - CAUSTIC_D0) / (CAUSTIC_D1 - CAUSTIC_D0))
                           : mix(d.r, d.g, clamp((depth - CAUSTIC_D1) / (CAUSTIC_D2 - CAUSTIC_D1), 0.0, 1.0));
  }
  return mix(1.0, v, clamp(depth / CAUSTIC_D0, 0.0, 1.0));   // no caustic at zero depth
}
