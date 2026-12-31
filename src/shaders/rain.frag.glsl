// rain.frag.glsl - the rain streak's colour and alpha.
// Uniforms (spaces): uStreakColor linear radiance (CPU-side: the sky brightened
// by the key light, so streaks read as lit water and get redder at sunset);
// uOpacity peak alpha at amount 1; uFogDensity 1/m, uFogHeight vec2 (a,b) and
// uFogBank 1/m - the same fog scalars terrain.frag and water.frag use, from
// render/light.ts / render/clouds/cloudSystem.ts through shared/uniforms.ts.
// Varyings: vFade 0..1 (from rain.vert.glsl: amount x edge/near fades);
// vViewDepth metres along -Z.
// Model: a streak is a thin semi-transparent line, so its only job is alpha. It
// fades out with the scene fog rather than being tinted by it: blending a pale
// line to alpha 0 over an already-fogged background looks the same as tinting it
// toward the fog colour, and costs one exp2 instead of a sky evaluation.
// Invariants: transparent, depthWrite off, depthTest on - a streak behind a hill
// must be hidden by it, which is what makes rain feel enclosed by the terrain.
// Tone mapping and the output encode are manual, exactly as in terrain.frag: a
// ShaderMaterial gets neither from the renderer.
// How to change safely: keep the alpha below ~0.6 - dense streaks read as a grey
// curtain and hide the world the shot is supposed to show.

#include "lib/fog.glsl"

uniform vec3 uStreakColor;
uniform float uOpacity;
uniform float uFogDensity;
uniform vec2 uFogHeight;
uniform float uFogBank;

varying float vFade;
varying float vViewDepth;


void main() {
  if (vFade <= 0.0) discard; // amount 0 or fully faded box edge: no blending at all
  // the box is eye-centred, so the ray's mean altitude is the eye's own: pass
  // cameraPosition for both endpoints (fog.glsl averages them anyway)
  float fogD =
    uFogDensity *
      altitudeFalloff(uFogHeight.x, uFogHeight.y, cameraPosition.y, cameraPosition.y) +
    bankFogDensity(uFogBank);
  float alpha = vFade * uOpacity * (1.0 - fogFactor(vViewDepth, fogD));
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(uStreakColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
