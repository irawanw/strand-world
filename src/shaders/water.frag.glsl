// water.frag.glsl - the sea surface: a real air/water interface.
// Purpose: make every basin where H < uSeaLevel read as WATER, with the physics that
// does it: the bed seen THROUGH a column that absorbs per channel, light in-scattered
// by that column, sub-surface glow on the thin crests, the sky and the mirrored
// coastline reflected with a roughness-aware Fresnel, foam where the FFT displacement
// folds over, lace where the last set left it, and sun glitter where the pixel runs
// out of facets. Port of the fragment half of ultra-water's OceanSurface.js (MIT, pin
// in THIRD_PARTY_NOTICES.md), adapted to this renderer's sky, fog, wind and shore.
//
// Depth look: the bed used to be tinted by terrain.frag
// (`mix(albedo, uWaterDeep, 1 - exp(-depth * uWaterAbsorb))`) because
// this pass knew nothing about depth. It knows now - render/water/sceneBuffers.ts
// renders the opaque scene plus a depth texture before the frame - so absorption lives
// HERE and the terrain's own tint is switched off while refraction is on (one source
// of truth, config/water.ts `refraction`).
// Why alpha is 1 and not a Fresnel/depth ramp: `uSceneColor` holds the opaque scene
// rendered before this frame, so the bed the pixel looks through is ALREADY inside
// `refracted` - attenuating it by T = exp(-absorption*thickness) and adding the
// in-scattered column plus the mirror is the whole composite, and any transparency
// left in the blend would count the bed twice. The cost of that choice is resolution:
// the seabed arrives at `refraction.scale` of the drawing buffer, which is where the
// tuning knob is. When the pass is skipped (the `low` quality preset, or a frame with
// no sea in the frustum) `uRefractOn` is 0, the body falls back to `uWaterDeep`, and
// Fresnel-driven transparency over the terrain-tinted bed is the pre-pass look again.
//
// Waves: a band-limited JONSWAP sea simulated on the GPU by the vendored
// OceanSim (third_party/ultra-water: Tessendorf FFT, four cascades of 256^2 stacked
// in one atlas - 600 m swell, 85 m wind sea, 12 m chop, 2.1 m capillary, a 300 s
// seamless loop). This shader reads the SLOPE textures - RGBA = (dh/dx, dh/dz,
// dh/dx^2, dh/dz^2) - for the normal and the unresolved slope, and the DISPLACEMENT
// textures' .w (the temporally recovered Jacobian, 1 = calm) for the breaking crests.
//
// Distance: each cascade's own mip chain is its band-limit, and the alpha channels
// make that loss measurable - a texel of the 2.1 m capillary cascade is millimetres of
// slope, so past a few metres the mips have to average it away or the sea is moire.
// What the mips drop widens the glint (the roughness stage), and Kaplanyan's
// geometric variance (the normal's change across the pixel) widens it further, which
// is also what stops the flat, damped far field from becoming one white mirror at
// grazing angles: roughness-aware F90 (Lagarde & Dubois 2016) then refuses the last
// 15 % of the sky return.
//
// Wind: the SPECTRUM is a MEAN-wind state, baked on the CPU side by
// render/water/oceanSim.ts only when WIND_V1 moves past a threshold. A gust is ~250 m
// across and crosses a point in ~42 s, so windAt() cannot re-bake it per pixel; it
// scales the two choppiest cascades instead (uGustSteep), which is what makes a gust
// read as steeper water where it is.
// Shore: the same eikonal field the vertex displaces with (lib/shore.glsl)
// gives this pass the crest slope in the surf zone, the foam on the breaking crests,
// the thin glowing lip and the lace that outlives them. The FFT cascades are weighted
// by `cascadeDamp(depth)` here exactly as the vertex weights the displacement, so the
// shading and the geometry agree where the swell hands over to the breakers.
//
// Stages (the R-split, one writer per field - see water/seaState.glsl): main() only
// wires them. water/seaWaves.glsl (wind, cascades, normal, roughness, light, crest
// foam), water/seaUnder.glsl (the underside: Snell's window), water/seaTop.glsl
// (column, reflection, specular, bubble layer, debug views), water/seaFog.glsl (the
// fog tail).
// Uniforms: the shared object U (render/shared/uniforms.ts), spread by the material -
//   uSunDir (astronomical sun: what skyRadiance() and the mirrored sky see),
//   uKeyDir/uKeyColor (the light that shades and glints: sun by day, moon at night),
//   uSkyColor (the sky integral: in-scatter, ambient, the blurred-sky stand-in),
//   uSeaLevel, uFogDensity + uFogHeight + uFogBank, uTime (seconds), uWindDir (unit XZ
//   heading), uWindSpeed + uGust, uWaterDeep (the fallback body without refraction).
//   Private to this material: uFresnel0, uWindRefMps, uSlope0..3, uGustSteep,
//   uMssBase/uMssPerMps/uMssFloor, uSpecClamp, uRoughSkyMix, uRainRings/uRainRingAmp,
//   and the offscreen-pass set - uResolution (drawing buffer px), uNearFar (camera,
//   metres), uCamForward, uSceneColor/uSceneDepth (the refraction pass), uReflection +
//   uReflMatrix + uRefractOn/uReflOn (the planar pass and the two "did it draw this
//   frame" flags), uFoamTex (render/water/foamTexture.ts), uAbsorption (1/m),
//   uScatterColor, uFoamTint, uSSS (peak, view, diffuse, -), uFoam (jacBias, jacScale,
//   contactBand m, brightness), uSurface (baseRoughness, refraction, reflection
//   distortion), uGlint, uDebug.
// Varyings from water.vert.glsl: vWorld (world metres), vView (view space), vViewDepth.
// Output: linear colour + alpha; the tail applies ACES and the sRGB encode by hand, so
//   the sea tone-maps on the same curve as the land and the sky.
// Invariants: the normal comes from the simulated slopes only (no analytic sine, no
//   tiling noise texture); fog is applied last with the shared chunks, so the sea fogs
//   into the same horizon band as the terrain; the two extra passes are skipped
//   together whenever the sea plane is not in the frustum, and `uRefractOn`/`uReflOn`
//   say so, so a stale target is never sampled; the underside of the surface shades
//   Snell's window instead of the top-side model.
// How to change safely: reuse lib/lighting.glsl, lib/fog.glsl, lib/sky.glsl,
//   lib/clouds.glsl, lib/rain.glsl, lib/foam.glsl and lib/glint.glsl through
//   resolveGlsl(), never fork them. Never add a second wave model here - change the
//   SPECTRUM (render/water/oceanSim.ts + WATER_V1.fft). `uDebug` (URL `?wdbg=`) draws
//   1 normal, 2 specular, 3 foam (crest, cover, shore), 4 roughness (alpha, geometric,
//   unresolved), 5 Fresnel, 6 the water body, 7 the reflection: use it before changing
//   any of the terms, because each one is invisible in the final colour alone.

#include "lib/sky.glsl"
#include "lib/clouds.glsl"
#include "lib/lighting.glsl"
#include "lib/fog.glsl"
#include "lib/wind.glsl"
#include "lib/rain.glsl"
// the FFT helpers (cascadeDamp, depthSample, uDisp0..2) - the displacement itself
// stays in water.vert.glsl; uLength comes from this chunk now.
#include "lib/sea.glsl"
// The bubble layer and the glitter take every input as a parameter, so they may be
// included before this pass declares its own uniforms.
#include "lib/foam.glsl"
#include "lib/glint.glsl"

uniform vec3 uSunDir;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uSkyColor;

uniform float uFogDensity;
uniform float uFogBank; // extra 1/m inside the low bank (cloudSystem)
uniform vec2 uFogHeight;
uniform float uTime;
uniform float uSeaLevel;

// The shore fields (uShore* are declared by this chunk, along with shoreSample).
#include "lib/shore.glsl"

uniform vec2 uWindDir;
uniform vec3 uWaterDeep;
uniform float uWindSpeed;
uniform float uGust;

uniform vec4 uRainRings; // (cell spacing m, ring life s, final radius m, sigma m)
uniform float uRainRingAmp;

uniform float uFresnel0;
uniform float uWindRefMps; // the m/s the gust scale is calibrated at

uniform sampler2D uSlope0;
uniform sampler2D uSlope1;
uniform sampler2D uSlope2;
uniform sampler2D uSlope3;

uniform float uGustSteep; // 0..1: how far the local gust moves the chop cascades
uniform float uMssBase; // Cox-Munk large-scale mean square slope at zero wind
uniform float uMssPerMps; // ... and per m/s of the 10 m wind
uniform float uMssFloor; // roughness floor, mean square slope units
uniform float uSpecClamp; // HDR clamp on the specular term, before the tone map
uniform float uRoughSkyMix; // roughness -> whole-sky return, see config/water.ts

uniform vec2 uResolution;
uniform float uTanHalfFov; // tan(camera.fov/2): foam Nyquist footprint (seaFoamLayer)
uniform vec2 uNearFar;
uniform vec3 uCamForward;
uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform sampler2D uReflection;
uniform mat4 uReflMatrix;
uniform float uRefractOn; // weight 0..1 of the refraction pass (0 = it did not draw)
uniform float uReflOn; // ... and the planar reflection pass
uniform float uReflFlipV; // 1 on WebGPU (target row 0 at top), 0 on GL
uniform sampler2D uFoamTex;
uniform vec3 uAbsorption; // Beer-Lambert, 1/m per channel
uniform vec3 uScatterColor; // what the column scatters back
uniform vec3 uFoamTint; // thin foam: the water showing through the bubbles
uniform vec4 uSSS; // peak, view, diffuse, -
uniform vec4 uFoam; // jacBias, jacScale, contact band m, brightness
uniform vec3 uSurface; // base roughness, refraction strength, reflection distort
uniform float uGlint;
uniform float uDebug;
/* Stage-cost mask (URL `?seacut=`, debug only, 0 = the shipped shader): bit 1 drops
 * the per-pixel sky+cloud reflection (uses the ambient instead), 2 the glint, 4 the
 * foam layer, 8 the refraction sample, 16 the planar mirror, 32 the whole surface
 * (a flat colour after the vertex stage). It exists so the sea's GPU cost can be
 * attributed term by term on the real card; every bit off is the live program. */
uniform float uSeaCut;
/* GLSL ES 1.00 has no bitwise operators: read one bit of the mask arithmetically. */
float seaCutBit(float bit) { return mod(floor(uSeaCut / bit), 2.0); }

varying vec3 vWorld;
varying vec3 vView;
varying float vViewDepth;

#include "water/seaState.glsl"
#include "water/seaWaves.glsl"
#include "water/seaUnder.glsl"
#include "water/seaTop.glsl"
#include "water/seaFog.glsl"

void main() {
  if (seaCutBit(32.0) > 0.5) { gl_FragColor = vec4(0.10, 0.22, 0.30, 1.0); return; }
  SeaState st;
  st.p = vWorld.xz;
  st.uv = gl_FragCoord.xy / uResolution;
  seaWaves(st);
  seaNormal(st);
  seaRoughness(st);
  seaLight(st);
  seaFoamSources(st);
  if (st.under) {
    seaUnderSide(st);
  } else {
    seaRefraction(st);
    seaBody(st);
    seaReflection(st);
    seaSpecular(st);
    // The composite. WITH the refraction pass the bed has already arrived inside
    // `refracted`, so the sea REPLACES the pixel (alpha 1): blending a translucent
    // surface over the framebuffer would add the bed a second time, and it is the
    // per-channel transmission `T` that carries the depth look, which a scalar
    // blend factor cannot express. WITHOUT the pass (the quality tier that skips
    // it, or a frame the pass was skipped on) the bed stays in the framebuffer and
    // Fresnel transparency is what makes a 1 m shelf see-through.
    st.src = mix(st.body, st.refl, st.F) + st.spec;
    st.alpha = mix(clamp(0.22 + 6.0 * st.F, 0.0, 1.0), 1.0, uRefractOn);
    seaFoamLayer(st);
    seaDebug(st);
    st.col = st.src;
  }
  seaFog(st);

  gl_FragColor = vec4(st.col, st.alpha);
  // Only the linear->sRGB encode: the tone mapping already happened per term
  // inside `tm`, because the sampled buffers come in pre-tone-mapped (see the
  // helper).
  #include <colorspace_fragment>
}
