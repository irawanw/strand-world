// skyDome.frag.glsl - the dome's fragment stage (analytic sky, clouds).
// Purpose: evaluate the sky for one view direction and composite the cloud sheet
// into it, so the dome, the sea's mirror and the terrain's fog show the same
// weather (they all call the same two chunk functions).
// Uniforms: uSunDir the ASTRONOMICAL sun (the disc and the sunset glow must sit
//   where the sun really is, not at the night-blended key light);
//   uSkyParams/uSkyTune/uSkyMoon for lib/sky.glsl; uTime, uWindDir, uWindSpeed
//   for the sheet's drift; uCloudTex/uCloudShape/uCloudGeom/uCloudLit/
//   uCloudAmbient/uCloudShadow come from lib/clouds.glsl, which declares them.
//   All of them are the shared object U (render/shared/uniforms.ts), spread by
//   the material, so nothing is copied per frame.
// Varyings: vDir - object-space position on the sphere, i.e. the view ray.
// Spaces: world for dir and for the sheet's ground hit; `cameraPosition` is the
//   three.js built-in eye position.
// Order matters: lib/sky.glsl BEFORE lib/clouds.glsl (cloudOverSky calls
// skyHgPhase). Tonemapping/colour space run last, so the sky lands on the same
// curve as fully-fogged terrain - the reason the horizon has no band.

#include "lib/sky.glsl"
#include "lib/clouds.glsl"

varying vec3 vDir;
uniform vec3 uSunDir;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindSpeed;

void main() {
  vec3 dir = normalize(vDir);
  vec3 sun = normalize(uSunDir);
  vec3 sky = skyRadiance(dir, sun);
  sky = cloudOverSky(sky, dir, cameraPosition, sun, uWindDir * uWindSpeed, uTime);
  gl_FragColor = vec4(sky, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
