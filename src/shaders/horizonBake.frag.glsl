// horizonBake.frag.glsl - one texel of the horizon map: the tangent of the
// highest skyline in four azimuths, written by render/shadow/horizonBake.ts.
// Purpose: mountains that stand between the sun and a valley are a property of
// the terrain, not of the frame, so the answer is baked once at boot from the
// DEM instead of ray-marched per pixel. Two passes (uDirBase 0 and 4) keep the
// eight dirs inside one vec4 each; lib/horizon.glsl reads them back.
// Inputs: gl_FragCoord - the target pixel (texel space == target space, origin
// bottom-left, which is also texture() uv space); uDem - R32F metres, the DEM's
// level-0 grid; uWorldSize - the metres the target spans (the world square);
// uDemSpan - the metres the DEM grid spans (n * cellM, NOT worldSize: they are
// 1.5 % apart and using the wrong one slides the skyline); uDirBase - 0 or 4;
// uSteps (count), uFirstM/uGrowth/uMaxM - the ray-march schedule; uLift - the
// eye height added to the local ground; uTargetPx - the target size in pixels.
// Outputs: outColor.rgb(a) = clamp(tan(horizon) / 4, 0, 1) for uDirBase + 0..3,
// i.e. a 4.0 tangent (76 deg) saturates the byte. The /4 scale is mirrored in
// lib/horizon.glsl's * 4.0 - change both.
// Invariants: the march starts AT the eye (r = uFirstM) and never samples behind
// itself, so a texel is a function of its own (x, z) alone - no neighbour reads,
// which is why one pass per four dirs is enough and the bake is deterministic.
// How to change safely: RawShaderMaterial gets NO three prefix - keep the
// explicit precision lines and `texture()` (ES3). The step loop is bounded by
// the constant 64 because GLSL needs a static bound; uSteps is the real limit.
precision highp float;
precision highp int;

uniform sampler2D uDem;
uniform float uWorldSize;
uniform float uDemSpan;
uniform float uTargetPx;
uniform int uDirBase;
uniform float uSteps;
uniform float uFirstM;
uniform float uGrowth;
uniform float uMaxM;
uniform float uLift;

layout(location = 0) out vec4 outColor;

/** Metres above sea level at world (x, z): the DEM texel grid is texel-centred
 * (texel i covers -half + (i + 0.5) * cell), which is exactly what a LinearFilter
 * uv of x / span + 0.5 lands on. Clamp-to-edge outside the window. */
float demM(vec2 xz) {
  return texture(uDem, xz / uDemSpan + 0.5).r;
}

/** tan(elevation) of the skyline seen from `xz` toward azimuth `az` (0 = north
 * (-Z), clockwise, the camera yaw convention). */
float horizonTan(vec2 xz, float az) {
  vec2 dir = vec2(sin(az), -cos(az));
  float h0 = demM(xz) + uLift;
  float best = 0.0;
  float r = uFirstM;
  for (int k = 0; k < 64; k++) {
    if (float(k) >= uSteps || r > uMaxM) break;
    best = max(best, (demM(xz + dir * r) - h0) / r);
    r *= uGrowth;
  }
  return best;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uTargetPx;
  vec2 xz = (uv - 0.5) * uWorldSize;
  // Four explicit components, not a loop writing outColor[j]: glslang's ES
  // profile refuses a variable index into a fragment output ("variable indexing
  // fragment shader output array"), even though the ES spec allows it.
  float b = float(uDirBase);
  outColor = vec4(
    clamp(horizonTan(xz, b * 0.7853982) / 4.0, 0.0, 1.0),
    clamp(horizonTan(xz, (b + 1.0) * 0.7853982) / 4.0, 0.0, 1.0),
    clamp(horizonTan(xz, (b + 2.0) * 0.7853982) / 4.0, 0.0, 1.0),
    clamp(horizonTan(xz, (b + 3.0) * 0.7853982) / 4.0, 0.0, 1.0));
}
