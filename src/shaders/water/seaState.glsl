/* water/seaState.glsl - the state the sea's fragment stages pass along, plus the
 * small helpers every stage shares.
 *
 * water.frag.glsl runs the stages in order; each stage writes only its own
 * fields and reads what earlier stages left (one writer per field):
 *   the caller (main)  p, uv
 *   seaWaves           sh, depthBelow, damp, shore, gust, s0..s3, grad
 *   seaNormal          n, under, V, dist, nS, NoV, NoL, viewCos
 *   seaRoughness       rough, variance, geoVar
 *   seaLight           shade, sun, ambient
 *   seaFoamSources     j, jac, foamCrest
 *   seaUnderSide       col, alpha                      (back face only)
 *   seaRefraction      thick, refracted
 *   seaBody            T, body
 *   seaReflection      F, refl, planar
 *   seaSpecular        Hv, spec
 *   the caller         src, alpha (composite), col
 *   seaFoamLayer       fm, and it mixes foam into src/alpha
 *   seaDebug           src, alpha (only while uDebug > 0)
 *   seaFog             col, alpha                      (last stage)
 * PORT EDITS (WebGPU TSL mapping): the slope cascades are bound as one 2d-array
 * texture - WebGPU allows 16 sampled textures per fragment stage, the GLSL
 * samples 18 distinct samplers. Layer c is the same texel uSlope{c} sampled.
 * How to change safely: a new field gets exactly one writing stage; the debug
 * views read, never write. Keep the stage order - roughness must run before
 * reflection (F90 reads rough), and fog runs after both faces. */
#include "lib/shore.glsl"

const float PI = 3.141592653589793; // three.js does not inject <common> into a
// ShaderMaterial, so the GGX normalisation brings its own.

struct SeaState {
  vec2 p;           // world XZ, metres
  vec2 uv;          // fragment uv in the drawing buffer
  vec4 sh;          // shoreSample(p): the shore field's packed channels at p
  float depthBelow; // depthSample(p): metres of water at p
  vec3 damp;        // cascadeDamp(depthBelow): shallow weight per cascade
  Shore shore;      // shoreWaves(p, sh): surf slope, foam, lip, residual lace
  float gust;       // local wind / reference speed, clamped 0.35..2.2
  vec4 s0, s1, s2, s3; // cascade slopes: xy = slope, zw = second moments
  vec2 grad;        // summed surface slope d/dx, d/dz (cascades + shore + rain)
  vec3 n;           // wave normal (unit, flipped to the face the eye sees)
  bool under;       // camera below the surface (back face)
  vec3 V;           // unit vector from the surface point to the camera
  float dist;       // metres to the camera
  float pxM;        // the pixel's world footprint, metres (fwidth of XZ, uniform flow)
  float pxMin;      // the pixel's SHORT world side (across the view), metres
  vec2 nS;          // surface tilt projected to screen space (distortion push)
  float NoV;        // dot(n, V), floored
  float NoL;        // dot(n, key light)
  float viewCos;    // cosine against the camera forward, floored
  float rough;      // specular roughness (sqrt of the total alpha squared)
  float variance;   // resolved slope variance the cascades delivered
  float geoVar;     // Kaplanyan geometric variance from dFdx/dFdy of n
  float shade;      // cloud shade (1 = full sun)
  vec3 sun;         // key light x cloud shade
  vec3 ambient;     // sky integral
  vec3 j;           // the three displacement-cascade Jacobians (debug view 13)
  float jac;        // summed fold measure (1 = calm)
  float foamCrest;  // crest foam 0..1 from the Jacobian
  vec3 Hv;          // half vector V + key light (specular + foam)
  float thick;      // water column thickness along the ray, metres
  vec3 refracted;   // the bed sample through the surface (tone-mapped)
  vec3 T;           // Beer-Lambert transmission of that column
  vec3 body;        // refracted * T + (inscatter + sss) * (1 - T)
  float F;          // Fresnel with the roughness-aware F90
  vec3 refl;        // analytic sky + planar mirror composite (tone-mapped)
  vec4 planar;      // the raw planar-mirror tap (debug view 15)
  vec3 spec;        // sun specular (tone-mapped, HDR-clamped)
  vec4 fm;          // foam layer: rgb + coverage
  vec3 src;         // the top-side composite before fog
  vec3 col;         // the face's colour before fog
  float alpha;      // final alpha
};

/** Non-linear window depth -> metres. The depth texture holds the same [0,1]
 * values the depth test consumed, so the camera's own near/far undo the
 * projection (uNearFar). */
float seaLinearDepth(float d) {
  float z = d * 2.0 - 1.0;
  return 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
}

/** One FFT cascade's slope contribution at world p. The uv is the world position
 * in units of that cascade's tile (the sim tiles at `tileM` metres by
 * construction), and the sampler's own mip choice IS the band-limit: the
 * capillary cascade's texels are millimetres of slope, so past a few metres
 * they must average out - and the .zw second moments report that loss honestly,
 * which a normal map cannot. `gust` scales the slope and its square together, so
 * a steepened cascade is also a rougher one. `damp` is the same shallow-water
 * weight the vertex applies to the displacement (cascadeDamp): a wave that is
 * not moving the surface must not tilt its normal either. */
vec4 cascadeSlope(sampler2D tex, vec2 p, float tileM, float gust, float damp) {
  vec4 s = texture2D(tex, p / tileM);
  float g = gust * damp;
  return vec4(s.xy * g, s.zw * g * g);
}

/** The offscreen buffers (uSceneColor, uReflection) are drawn by THIS renderer,
 * which applies ACES per material, so their content arrives tone-mapped. Every
 * colour this shader generates goes through the same curve here, so the
 * composite never mixes two encodings. The alternative - one tone map at the
 * tail - compresses the seabed twice and dulls the 10 cm shelf next to dry
 * sand, which is the seam the eye checks. `toneMapping()` is three's own prefix
 * helper and exists only when the renderer has a tone mapper, hence the guard. */
vec3 tm(vec3 c) {
#ifdef TONE_MAPPING
  return toneMapping(c);
#else
  return c;
#endif
}

/* NaN-paint helper. TV static over the sea is one non-finite texel per
 * speckle; the debug views name the STAGE that holds it (magenta on dark grey),
 * so the guard goes at the source - a divide, a pow, a normalize - not as a
 * clamp at the end. isnan/isinf are GLSL ES 3.00 (WebGL2). */
bool nf1(float v) { return isnan(v) || isinf(v); }
bool nf2(vec2 v) { return nf1(v.x) || nf1(v.y); }
bool nf3(vec3 v) { return nf2(v.xy) || nf1(v.z); }
bool nf4(vec4 v) { return nf3(v.xyz) || nf1(v.w); }
