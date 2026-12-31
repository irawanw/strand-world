// webgpuSky.wgsl - shaders/lib/sky.glsl skyRadiance in WGSL for the trace pass.
// Values are copied from sky.glsl (Preetham/Hoffman/Wimmer 1999, MIT three Sky.js).
// Reads sky params/tune/moon from uTrace (binding 10 declared in webgpuTraceBind).

const SKY_PI = 3.141592653589793;
const SKY_TOTAL_RAYLEIGH = vec3f(5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5);
const SKY_MIE_CONST = vec3f(1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14);
const SKY_RAYLEIGH_ZENITH_M = 8.4e3;
const SKY_MIE_ZENITH_M = 1.25e3;
const SKY_CUTOFF_ANGLE = 1.6110731556870734;
const SKY_CUTOFF_STEEPNESS = 1.5;
const SKY_SUN_DISC_COS = 0.9999566769464484;
const SKY_MOON_DISC_COS = 0.999975;
const SKY_THREE_OVER_16PI = 0.05968310365946075;
const SKY_ONE_OVER_4PI = 0.07957747154594767;
const SKY_NIGHT_HORIZON = vec3f(0.02, 0.032, 0.075);
const SKY_NIGHT_ZENITH = vec3f(0.004, 0.008, 0.024);

fn skyNightFactor(sunY: f32) -> f32 {
  return sstep(0.06, -0.06, sunY);
}

fn skyRayleighPhase(cosTheta: f32) -> f32 {
  return SKY_THREE_OVER_16PI * (1.0 + cosTheta * cosTheta);
}

fn skyHgPhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  return SKY_ONE_OVER_4PI * ((1.0 - g2) / pow(1.0 - 2.0 * g * cosTheta + g2, 1.5));
}

fn skySunIntensity(sunY: f32) -> f32 {
  let zenith = acos(clamp(sunY, -1.0, 1.0));
  return uTrace.skyTune.x * max(0.0, 1.0 - exp(-((SKY_CUTOFF_ANGLE - zenith) / SKY_CUTOFF_STEEPNESS)));
}

fn skyStarHash(p: vec3f) -> f32 {
  let c = fract(p * (1.0 / 300.0) * vec3f(17.0, 23.0, 31.0) + vec3f(0.113, 0.271, 0.419));
  return fract(dot(c, vec3f(0.6180, 0.3141, 0.7243)) * 9.0);
}

// The sky along a ray. discK scales the sun disc: 1 for the sky itself, 0 for the AIR a
// cloud march mixes in (a ray aimed at the sun must not carry the disc into the cloud's
// own colour - that drew a white sun inside thick cloud).
fn skyRadiance(dirIn: vec3f, sunDirIn: vec3f) -> vec3f { return skyRadianceK(dirIn, sunDirIn, 1.0); }
fn skyAir(dirIn: vec3f, sunDirIn: vec3f) -> vec3f { return skyRadianceK(dirIn, sunDirIn, 0.0); }

fn skyRadianceK(dirIn: vec3f, sunDirIn: vec3f, discK: f32) -> vec3f {
  let dir = normalize(dirIn);
  let sunDir = normalize(sunDirIn);
  let sp = uTrace.skyParams;
  let st = uTrace.skyTune;
  let betaR = SKY_TOTAL_RAYLEIGH * sp.y;
  let betaM = 0.434 * (0.2 * sp.x * 10e-18) * SKY_MIE_CONST * sp.z;
  let sunE = skySunIntensity(sunDir.y);
  let zenithAngle = acos(max(0.0, dir.y));
  let inverse = 1.0 / (cos(zenithAngle) +
    0.15 * pow(93.885 - ((zenithAngle * 180.0) / SKY_PI), -1.253));
  let fex = exp(-(betaR * (SKY_RAYLEIGH_ZENITH_M * inverse) +
    betaM * (SKY_MIE_ZENITH_M * inverse)));
  let cosTheta = dot(dir, sunDir);
  let scatter = (betaR * skyRayleighPhase(cosTheta * 0.5 + 0.5) +
    betaM * skyHgPhase(cosTheta, sp.w)) / (betaR + betaM);
  var lin = pow(sunE * scatter * (vec3f(1.0) - fex), vec3f(1.5));
  lin *= mix(vec3f(1.0), pow(sunE * scatter * fex, vec3f(0.5)),
    clamp(pow(1.0 - sunDir.y, 5.0), 0.0, 1.0));
  let l0 = vec3f(0.1) * fex;
  let sunDisc = clamp((cosTheta - SKY_SUN_DISC_COS) * 50000.0, 0.0, 1.0);
  let disc = (760.0 * sunDisc * discK) * min(sunE * fex, vec3f(80.0));
  var sky = (lin + l0) * st.y + disc + vec3f(0.0, 0.0003, 0.00075);
  let nightF = skyNightFactor(sunDir.y);
  if (nightF > 0.0) {
    var night = mix(SKY_NIGHT_HORIZON, SKY_NIGHT_ZENITH, sstep(0.0, 0.6, dir.y)) * st.z;
    if (dir.y > 0.0) {
      if (st.w > 0.0) {
        let cellPos = floor(dir * 300.0);
        let h = skyStarHash(cellPos);
        let star = step(0.9985, h) * (0.25 + 0.75 * fract(h * 17.0));
        night += vec3f(0.9, 0.95, 1.0) * star * 0.05 * st.w;
      }
      let moon = sstep(SKY_MOON_DISC_COS - 2e-5, SKY_MOON_DISC_COS + 2e-5,
        dot(dir, -sunDir));
      night += vec3f(0.85, 0.9, 1.0) * moon * uTrace.moon.x;
    }
    sky = mix(sky, night, nightF);
  }
  return sky;
}
