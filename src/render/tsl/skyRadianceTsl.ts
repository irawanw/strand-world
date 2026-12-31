/* skyRadianceTsl.ts — `skyRadiance(dir, sun)` as a reusable TSL node builder (WG2a).
 * Purpose: inlined the sky model inside the dome material, where only a dome could
 * call it. The terrain's fog needs the SAME function - `terrain.frag.glsl` colours its
 * aerial perspective with `skyRadiance(fogDir, uSunDir)` so a distant ridge melts into
 * the exact band of sky behind it - so the model moves here, term for term, and
 * the dome calls it too. One copy on the WebGPU path, the same one the GLSL path has.
 * Inputs: a unit view-direction node (world space) and the four TSL uniform nodes this
 * module owns. `sync()` copies them from the shared `U` bag once per frame (light.ts is
 * the one writer of U; this is a reader, exactly like skyTsl.ts).
 * Output: LINEAR radiance (renderer tone-maps and encodes).
 * Model: Preetham/Hoffman/Wimmer 1999 single scattering, Rayleigh + Mie, three's
 * Sky.js constants, the 0.53 deg sun disc, night = deep blue floor + deterministic star
 * cells + moon opposite the sun. `sky.glsl` carries the derivation; the numbers here
 * are its numbers (verified the plate to 0.25/255 with `?clouds=0`).
 * NOT ported: the cloud composite (`cloudOverSky`),.
 * How to change safely: change sky.glsl and this file together; the dome and every fog
 * colour in the game read it. */
import * as THREE from 'three';
import {
  Fn,
  acos,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  min,
  mix,
  normalize,
  pow,
  smoothstep,
  step,
  uniform,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { U } from '../shared/uniforms';

const SKY_PI = 3.141592653589793;
const TOTAL_RAYLEIGH = new THREE.Vector3(5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5);
const MIE_CONST = new THREE.Vector3(1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14);
const RAYLEIGH_ZENITH_M = 8.4e3;
const MIE_ZENITH_M = 1.25e3;
const CUTOFF_ANGLE = 1.6110731556870734; // pi / 1.95
const CUTOFF_STEEPNESS = 1.5;
// 0.53 deg solar diameter, as a cosine
const SUN_DISC_COS = 0.9999566769464484;
const MOON_DISC_COS = 0.999975;
const THREE_OVER_16PI = 0.05968310365946075;
const ONE_OVER_4PI = 0.07957747154594767;
const NIGHT_HORIZON = new THREE.Vector3(0.02, 0.032, 0.075);
const NIGHT_ZENITH = new THREE.Vector3(0.004, 0.008, 0.024);

export interface SkyRadianceTsl {
  /** LINEAR radiance for a unit view direction (world). */
  radiance(dir: Node<'vec3'>): Node<'vec3'>;
  /** The same sky WITHOUT the sun disc: the colour of the air in front of geometry (fog).
   *  The disc is ~760x the sky, so fogging a hill with it drew a white sun on the hill. */
  air(dir: Node<'vec3'>): Node<'vec3'>;
  /** Copy the shared U slots this model reads (once per frame). */
  sync(): void;
}

/** betaR / betaM: sky.glsl folds 0.434 * 0.2 * 10e-18 * mieConst into one factor. */
function betaTerms(uSkyParams: Node<'vec4'>): {
  betaR: Node<'vec3'>;
  betaM: Node<'vec3'>;
} {
  return {
    betaR: vec3(...TOTAL_RAYLEIGH.toArray()).mul(uSkyParams.y),
    betaM: vec3(...MIE_CONST.toArray())
      .mul(uSkyParams.z)
      .mul(uSkyParams.x.mul(2e-18).mul(0.434))
  };
}

/** Sun radiance with the "earth shadow hack" horizon falloff (Preetham 4.3).
 * Found the original's stray `-` on the divisor (it made the exponent positive,
 * clamped sunE to 0 and every daytime sky came out black); this is the fixed form. */
function sunElevation(sunDir: Node<'vec3'>, uSkyTune: Node<'vec4'>): Node<'float'> {
  const zenithSun = acos(clamp(sunDir.y, -1, 1));
  return uSkyTune.x.mul(
    max(0, float(1).sub(exp(zenithSun.sub(CUTOFF_ANGLE).div(CUTOFF_STEEPNESS))))
  );
}

/** Optical length along dir (Kasten-Young style air mass, clamped at the horizon). */
function airMass(dir: Node<'vec3'>): Node<'float'> {
  const zenithAngle = acos(max(0, dir.y));
  return float(1).div(
    cos(zenithAngle).add(
      pow(float(93.885).sub(zenithAngle.mul(180).div(SKY_PI)), -1.253).mul(0.15)
    )
  );
}

/** Rayleigh + Mie phase over the extinction normalised by the total beta. */
function phaseScatter(
  cosTheta: Node<'float'>,
  betaR: Node<'vec3'>,
  betaM: Node<'vec3'>,
  g: Node<'float'>
): Node<'vec3'> {
  const rayleighPhase = cosTheta.mul(0.5).add(0.5);
  const g2 = g.mul(g);
  return betaR
    .mul(float(THREE_OVER_16PI).mul(rayleighPhase.mul(rayleighPhase).add(1)))
    .add(
      betaM.mul(
        float(ONE_OVER_4PI).mul(
          float(1).sub(g2).div(pow(float(1).sub(g.mul(2).mul(cosTheta)).add(g2), 1.5))
        )
      )
    )
    .div(betaR.add(betaM));
}

/** Night: deep blue floor, one hash value per cube cell of direction (so the stars
 * sit still in EVERY screenshot), moon disc opposite the sun. */
function nightLayer(
  dir: Node<'vec3'>,
  sunDir: Node<'vec3'>,
  uSkyTune: Node<'vec4'>,
  uSkyMoon: Node<'float'>
): Node<'vec3'> {
  const above = step(0, dir.y); // 1 above the horizon
  const night = mix(
    vec3(...NIGHT_HORIZON.toArray()),
    vec3(...NIGHT_ZENITH.toArray()),
    smoothstep(0, 0.6, dir.y)
  ).mul(uSkyTune.z);
  const cell = floor(dir.mul(300));
  /* The twin of `skyStarHash` in shaders/lib/sky.glsl, including its fix: a hash
   * that ends in `fract` must keep every intermediate below ~32, or the threshold
   * reads the rounding of a large product instead of the cell, and whole
   * rectangles of cells light together as one block. 17/23/31 are coprime with
   * the 300-cell lattice, so each axis alone keeps 300 distinct fractions. */
  const c = fract(cell.mul(1 / 300).mul(vec3(17, 23, 31)).add(vec3(0.113, 0.271, 0.419)));
  const h = fract(dot(c, vec3(0.618, 0.3141, 0.7243)).mul(9));
  const star = step(0.9985, h).mul(float(0.25).add(fract(h.mul(17)).mul(0.75)));
  const moon = smoothstep(
    float(MOON_DISC_COS - 2e-5),
    float(MOON_DISC_COS + 2e-5),
    dot(dir, sunDir.negate())
  );
  const stars = vec3(0.9, 0.95, 1.0).mul(star).mul(0.05).mul(uSkyTune.w).mul(above);
  const moons = vec3(0.85, 0.9, 1.0).mul(moon).mul(uSkyMoon).mul(above);
  return night.add(stars).add(moons);
}

function makeSkyFn(withDisc = true) {
  /* sky.glsl's function term for term; the GLSL helpers (rayleighPhase, hgPhase,
   * sunIntensity, starHash) live in the small functions above, each with one call site.
   * The Fn wrapper is not cosmetic: the model uses `.toVar()` for its intermediates, and
   * an assign outside an Fn stack throws "No stack defined for assign operation" (found
   * on the 3060: the dome booted black the moment this moved out of inline Fn).
   * Layout in = the view direction AND the four model uniforms. Passing the uniforms as
   * ARGUMENTS (not closing over them) is required, not stylistic: a function that closes
   * over uniform nodes binds them through the function's own uniform table, and when the
   * function is inlined into a material with other uniforms the table resolves to the
   * WRONG slots (measured on the 3060: `normalize(uSunDir)` compiled as
   * `normalize(object.nodeUniform0)` where nodeUniform0 is the terrain's `uOrigin`, a
   * vec2 - "cannot assign vec2 to vec3", the whole pipeline invalid). As arguments they
   * are the CALLER's uniforms, which is what the binder expects. */
  const skyFn = Fn(
    ([dirIn, uSunDir, uSkyParams, uSkyTune, uSkyMoon]: [
      Node<'vec3'>,
      Node<'vec3'>,
      Node<'vec4'>,
      Node<'vec4'>,
      Node<'float'>,
    ]) => {
      const dir = normalize(dirIn).toVar();
      const sunDir = normalize(uSunDir).toVar();
      const { betaR, betaM } = betaTerms(uSkyParams);
      const sunE = sunElevation(sunDir, uSkyTune);
      const Fex = exp(
        betaR.mul(RAYLEIGH_ZENITH_M).add(betaM.mul(MIE_ZENITH_M)).mul(airMass(dir)).negate()
      ).toVar();

      const cosTheta = dot(dir, sunDir);
      const scatter = phaseScatter(cosTheta, betaR, betaM, uSkyParams.w);
      // in-scattered light: pow(1.5) is the model's empirical dusk boost, the mix()
      // adds the second-order glow that keeps the horizon bright at sunset
      const Lin = pow(sunE.mul(scatter).mul(float(1).sub(Fex)), 1.5).toVar();
      Lin.mulAssign(
        mix(
          vec3(1),
          pow(sunE.mul(scatter).mul(Fex), 0.5),
          clamp(pow(float(1).sub(sunDir.y), 5), 0, 1)
        )
      );
      const L0 = vec3(0.1).mul(Fex);

      const sunDisc = clamp(cosTheta.sub(SUN_DISC_COS).mul(50000), 0, 1);
      const disc = vec3(760).mul(sunDisc).mul(min(sunE.mul(Fex), 80));
      const sky = Lin.add(L0)
        .mul(uSkyTune.y)
        .add(withDisc ? disc : vec3(0))
        .add(vec3(0.0, 0.0003, 0.00075))
        .toVar();

      const nightF = smoothstep(0.06, -0.06, sunDir.y).toVar();
      return mix(sky, nightLayer(dir, sunDir, uSkyTune, uSkyMoon), nightF);
    },
    { dirIn: 'vec3', sunDirU: 'vec3', skyParamsU: 'vec4', skyTuneU: 'vec4', skyMoonU: 'float', return: 'vec3' }
  );

  return skyFn;
}

export function createSkyRadianceTsl(): SkyRadianceTsl {
  const uSunDir = uniform(new THREE.Vector3(0, 1, 0));
  const uSkyParams = uniform(new THREE.Vector4());
  const uSkyTune = uniform(new THREE.Vector4());
  const uSkyMoon = uniform(0);

  const skyFn = makeSkyFn();
  const airFn = makeSkyFn(false);

  const radiance = (dir: Node<'vec3'>): Node<'vec3'> =>
    skyFn(dir, uSunDir, uSkyParams, uSkyTune, uSkyMoon);
  const air = (dir: Node<'vec3'>): Node<'vec3'> =>
    airFn(dir, uSunDir, uSkyParams, uSkyTune, uSkyMoon);

  return {
    radiance,
    air,
    sync: () => {
      // light.ts wrote U this frame: copy into the TSL uniform values (the same
      // one-writer contract as the GLSL dome, only the binding is a copy here).
      (uSunDir.value as THREE.Vector3).copy(U.uSunDir.value);
      (uSkyParams.value as THREE.Vector4).copy(U.uSkyParams.value);
      (uSkyTune.value as THREE.Vector4).copy(U.uSkyTune.value);
      uSkyMoon.value = U.uSkyMoon.value;
    },
  };
}
