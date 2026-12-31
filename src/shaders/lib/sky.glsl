// sky.glsl - the shared analytic sky. One model for the sky dome, the
// terrain/water fog tint and the cloud lighting, so the horizon can never
// disagree with the fog.
//
// Technique: Preetham, Hoffman & Wimmer 1999, "A Practical Analytic Model for
// Daylight" (single-scattering Rayleigh + Mie with the Kasten-Young-style
// air-mass approximation), ported from three.js examples/jsm/objects/Sky.js
// (MIT) into a plain function so other shaders can call it. No LUT (PW guide).
//
// Uniforms (shared by reference through App.params, written per frame by
// render/light.ts from config/sky.ts):
//   uSkyParams vec4 = (turbidity, rayleigh, mieCoefficient, mieDirectionalG)
//   uSkyTune   vec4 = (sunBrightness, skyExposure, nightAmount, starAmount)
//   uSkyMoon  float = moon disc radiance multiplier (0 hides the moon)
// Arguments: unit world `dir` (the view ray, out of the eye) and unit world
// `sunDir` (toward the sun; render/sky/skyModel.ts places it).
// Output: LINEAR radiance, already multiplied by skyExposure and NOT tone
// mapped - every caller ends with <tonemapping_fragment> + <colorspace_fragment>
// exactly like render/shaders/terrain.frag.glsl.
//
// Invariants: skyRadiance is finite for any dir (including dir.y < 0, which the
// fog asks for when looking down); the sun disc is 0.53 deg, the true angular
// diameter; night/stars/moon fade in only through skyNightFactor, so dusk is
// one continuous blend.
// How to change safely: betaR/betaM here are the CPU twin in
// render/sky/skyModel.ts (totalRayleigh/MieConst) - change both or the sun
// colour and the sky hue drift apart. Judge with `npm run shots`
// (sky_dawn/sky_noon/sky_golden/sky_night).

uniform vec4 uSkyParams;
uniform vec4 uSkyTune;
uniform float uSkyMoon;

const float SKY_PI = 3.141592653589793238462643383279502884197169;
const float SKY_E = 2.71828182845904523536028747135266249775724709369995957;

// Rayleigh scattering coefficients (1/m) at the model's RGB primaries
// (680/550/450 nm) and MieConst = pi*(2pi/lambda)^2*K, K = (0.686,0.678,0.666).
const vec3 SKY_TOTAL_RAYLEIGH = vec3(5.804542996261093E-6, 1.3562911419845635E-5, 3.0265902468824876E-5);
const vec3 SKY_MIE_CONST = vec3(1.8399918514433978E14, 2.7798023919660528E14, 4.0790479543861094E14);
// optical path length at zenith, metres
const float SKY_RAYLEIGH_ZENITH_M = 8.4E3;
const float SKY_MIE_ZENITH_M = 1.25E3;
// "earth shadow hack": the sun's radiance falls off below about 18 deg elevation
const float SKY_CUTOFF_ANGLE = 1.6110731556870734; // pi / 1.95
const float SKY_CUTOFF_STEEPNESS = 1.5;
// 0.53 deg solar diameter, as a cosine
const float SKY_SUN_DISC_COS = 0.999956676946448443553574619906976478926848692873900859324;
// our moon is drawn a touch larger than the sun so it reads at a glance
const float SKY_MOON_DISC_COS = 0.999975;
const float SKY_THREE_OVER_16PI = 0.05968310365946075;
const float SKY_ONE_OVER_4PI = 0.07957747154594767;
// night palette (linear): deep blue at the horizon, near-black at the zenith
const vec3 SKY_NIGHT_HORIZON = vec3(0.020, 0.032, 0.075);
const vec3 SKY_NIGHT_ZENITH = vec3(0.004, 0.008, 0.024);

/* 0 while the sun is above +0.06 (3.4 deg elevation), 1 once it is 3.4 deg
 * below. Everything night-only (stars, moon, blue floor) is gated on this. */
float skyNightFactor(float sunY) {
  return smoothstep(0.06, -0.06, sunY);
}

/* Rayleigh phase function (isotropic-ish, 3/16pi). */
float skyRayleighPhase(float cosTheta) {
  return SKY_THREE_OVER_16PI * (1.0 + cosTheta * cosTheta);
}

/* Henyey-Greenstein phase for the forward-scattering aerosol lobe. */
float skyHgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return SKY_ONE_OVER_4PI * ((1.0 - g2) / pow(1.0 - 2.0 * g * cosTheta + g2, 1.5));
}

/* Solar radiance with the horizon falloff ("earth shadow hack", Preetham 4.3). */
float skySunIntensity(float sunY) {
  float zenith = acos(clamp(sunY, -1.0, 1.0));
  return uSkyTune.x * max(0.0, 1.0 - pow(SKY_E, -((SKY_CUTOFF_ANGLE - zenith) / SKY_CUTOFF_STEEPNESS)));
}

/* hash for the star field: one deterministic value per cube cell of direction,
 * so stars are fixed in the sky and identical in every screenshot.
 *
 * Rule: in a hash that ends in `fract`, EVERY intermediate must stay small
 * (|x| < 32), so the bits the threshold reads are the bits that came from the
 * cell. The previous form hashed the raw cell index (|p| up to 300) through a
 * dot biased by +33.33 and took `fract` of the product of two ~100-magnitude
 * terms, i.e. `fract` of ~2e4; a highp float's step there is 1.2e-3, so the
 * hash had ~800 values and NEIGHBOURING CELLS collapsed onto the same one. A
 * whole rectangle of cells then passed `step(0.9985, h)` together and lit as
 * one block - a star tile drawn as a hard-edged dotted square.
 *
 * 17, 23 and 31 are coprime with the 300-cell lattice, so each axis on its own
 * maps its 601 cell rows onto 300 distinct fractions, and the golden-ish weights
 * mix the three axes without a shared period. One step per axis (0.315, 0.217,
 * 0.673 of the hash) is what keeps a 2x2x2 group of cells from sharing a value. */
float skyStarHash(vec3 p) {
  vec3 c = fract(p * (1.0 / 300.0) * vec3(17.0, 23.0, 31.0) + vec3(0.113, 0.271, 0.419));
  return fract(dot(c, vec3(0.6180, 0.3141, 0.7243)) * 9.0);
}

vec3 skyRadiance(vec3 dir, vec3 sunDir) {
  vec3 betaR = SKY_TOTAL_RAYLEIGH * uSkyParams.y;
  vec3 betaM = 0.434 * (0.2 * uSkyParams.x * 10E-18) * SKY_MIE_CONST * uSkyParams.z;
  float sunE = skySunIntensity(sunDir.y);

  // optical length along dir (Kasten-Young style 1/(cos z + 0.15*...) clamp at
  // the horizon so the denominator never reaches 0)
  float zenithAngle = acos(max(0.0, dir.y));
  float inverse = 1.0 / (cos(zenithAngle) + 0.15 * pow(93.885 - ((zenithAngle * 180.0) / SKY_PI), -1.253));
  vec3 Fex = exp(-(betaR * (SKY_RAYLEIGH_ZENITH_M * inverse) + betaM * (SKY_MIE_ZENITH_M * inverse)));

  float cosTheta = dot(dir, sunDir);
  vec3 scatter = (betaR * skyRayleighPhase(cosTheta * 0.5 + 0.5) + betaM * skyHgPhase(cosTheta, uSkyParams.w)) / (betaR + betaM);
  // in-scattered sunlight; the pow(1.5) is the model's empirical dusk boost, the
  // mix() adds the second-order-ish glow that keeps the horizon bright at sunset
  vec3 Lin = pow(sunE * scatter * (1.0 - Fex), vec3(1.5));
  Lin *= mix(vec3(1.0), pow(sunE * scatter * Fex, vec3(1.0 / 2.0)), clamp(pow(1.0 - sunDir.y, 5.0), 0.0, 1.0));
  vec3 L0 = vec3(0.1) * Fex; // the model's own (weak) night term

  float sunDisc = clamp((cosTheta - SKY_SUN_DISC_COS) * 50000.0, 0.0, 1.0);
  vec3 disc = (760.0 * sunDisc) * min(sunE * Fex, 80.0);

  vec3 sky = (Lin + L0) * uSkyTune.y + disc + vec3(0.0, 0.0003, 0.00075);

  float nightF = skyNightFactor(sunDir.y);
  if (nightF > 0.0) {
    vec3 night = mix(SKY_NIGHT_HORIZON, SKY_NIGHT_ZENITH, smoothstep(0.0, 0.6, dir.y)) * uSkyTune.z;
    if (dir.y > 0.0) {
      if (uSkyTune.w > 0.0) {
        vec3 cell = floor(dir * 300.0);
        float h = skyStarHash(cell);
        float star = step(0.9985, h) * (0.25 + 0.75 * fract(h * 17.0));
        night += vec3(0.9, 0.95, 1.0) * star * 0.05 * uSkyTune.w;
      }
      // the moon sits opposite the sun (full moon at midnight)
      float moon = smoothstep(SKY_MOON_DISC_COS - 2e-5, SKY_MOON_DISC_COS + 2e-5, dot(dir, -sunDir));
      night += vec3(0.85, 0.9, 1.0) * moon * uSkyMoon;
    }
    sky = mix(sky, night, nightF);
  }
  return sky;
}
