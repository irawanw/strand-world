// foam.glsl - the bubble layer on top of the sea surface.
// Purpose: turn "how much foam is here, and how old" into a shaded cover over the
// water. Three sources compete for the pixel - a crest whose FFT Jacobian folded
// over, the whitewater the surf bore carries shoreward, and the lace the last set
// left behind - and each is THRESHOLDED against a tileable lace texture, so dense
// foam is nearly solid while ageing foam thins out to the lace network instead of
// fading to grey. The same tap gives a billow height (creases get AO) and a gradient
// that bumps the normal, which is what makes whitewater look lumpy rather than
// painted on.
// Vendored from Humpalumps/Ultra-Water (MIT) - src/water/OceanSurface.js, the FRAG
// foam block, at the pin in THIRD_PARTY_NOTICES.md.
//
// Uniforms: none declared here (this folder's rule). The caller owns uTime and
// passes it as `t`; the texture and the tunables come in as parameters.
//   tex  - the foam sheet baked by render/water/foamTexture.ts:
//          R = lace coverage, G = billow height, BA = 0.5 + d(billow)/duv / 64.
//   foam - (jacBias, jacScale, contactBandM, brightness) from config/water.ts.
//   tint - the colour of a THIN bubble film, i.e. the water showing through it.
// Inputs: `world` the displaced surface point (a coordinate tied to the front
//   direction would shear wherever the fronts curve, so the flow map is world-space),
//   `n` the water normal, `v` the view direction (surface -> eye), `H` the sun
//   half-vector (for the specular pop on dense bubbles), `sunDir` the unit key
//   direction, `sun` the shadowed key radiance, `ambient` the sky integral, and a
//   FoamField of cover values plus the two flow velocities.
// Outputs: vec4(rgb, cover); cover is the mix weight onto the water colour, already
//   reduced for thin foam so a 5 % film never hides the sea colour under it.
// How to change safely: the gradient decode (0.5 -> * 64) must stay the inverse of
// the encode in foamTexture.ts, and each sample scale multiplies it - change one and
// the billows light from the wrong side. The thresholds are deliberately above 1.0
// (1.05 - foam .. 1.3 - foam): the lace texture tops out near 0.85, so cover only
// appears where the pattern's ridges reach the threshold.

struct FoamField {
  float cover;    // crest + shoreline contact foam, 0..1
  float shore;    // the surf bore's whitewater, 0..1
  float residual; // lace left behind in the surf zone, 0..1
  vec2 flowVel;   // m/s the whitewater rides shoreward
  vec2 drift;     // m per cycle the residual lace drifts
};

struct FoamSample {
  float cover;
  float pat;
  float fh;
  vec2 fg;
  float dens;
};

/** The three competing sources (crest, shore bore, residual lace), each a
 * thresholded lace tap; the highest cover wins and carries its pattern state. */
FoamSample foamSources(sampler2D tex, vec3 world, float t, FoamField f) {
  FoamSample s;
  s.cover = 0.0;
  s.pat = 0.0;
  s.fh = 0.5;
  s.dens = 0.0;
  s.fg = vec2(0.0);
  if (f.cover > 0.0) {
    vec4 t0 = texture2D(tex, world.xz * 0.11);
    s.pat = t0.r * 0.65 + texture2D(tex, world.xz * 0.031 + 0.37).r * 0.35;
    s.cover = smoothstep(1.05 - f.cover, 1.3 - f.cover, s.pat) * sqrt(f.cover);
    s.fh = t0.g;
    s.fg = (t0.ba - 0.5) * 64.0 * 0.11;
    s.dens = f.cover;
  }
  if (f.shore > 0.0) {
    // Whitewater rides shoreward with the bore: a world-space flow map at the phase
    // speed, two phases crossfaded every half period (which also makes it churn).
    const float FLOW_T = 2.5; // s
    float f0 = fract(t / FLOW_T), f1 = fract(t / FLOW_T + 0.5), wb = abs(2.0 * f0 - 1.0);
    vec4 b0 = texture2D(tex, (world.xz - f.flowVel * (f0 * FLOW_T)) * 0.15);
    vec4 b1 = texture2D(tex, (world.xz - f.flowVel * (f1 * FLOW_T)) * 0.15 + 0.43);
    float sh_ = mix(b0.g, b1.g, wb);
    float sPattern = mix(b0.r, b1.r, wb) * 0.3 + sh_ * 0.45 + texture2D(tex, world.xz * 0.023 + 0.5).r * 0.25;
    float sCover = smoothstep(1.0 - f.shore * 1.1, 1.2 - f.shore * 1.1, sPattern) * sqrt(f.shore);
    if (sCover >= s.cover) {
      s.pat = sPattern;
      s.fh = sh_;
      s.dens = f.shore;
      s.fg = mix(b0.ba, b1.ba, wb) * (64.0 * 0.15) - 32.0 * 0.15;
    }
    s.cover = max(s.cover, sCover);
  }
  if (f.residual > 0.0) {
    // The lace the last set left behind, drifting shoreward (two-phase flow map).
    float fp = fract(t / 8.0);
    float r0 = texture2D(tex, (world.xz - f.drift * fp) * 0.06).r;
    float r1 = texture2D(tex, (world.xz - f.drift * fract(fp + 0.5)) * 0.06 + 0.5).r;
    float rp = mix(r0, r1, abs(2.0 * fp - 1.0));
    float rCover = smoothstep(1.2 - f.residual, 1.35 - f.residual, rp) * f.residual;
    if (rCover >= s.cover) {
      s.pat = rp;
      s.fh = 0.5;
      s.fg = vec2(0.0);
      s.dens = f.residual * 0.5;
    }
    s.cover = max(s.cover, rCover);
  }
  return s;
}

/** The lighting inputs, bundled so foamShade and foamLayer do not repeat them. */
struct FoamLight {
  vec3 n;
  vec3 v;
  vec3 H;
  vec3 sunDir;
  vec3 sun;
  vec3 ambient;
  vec4 foam;
  vec3 tint;
};

/** Billow bump + crease AO + bubble-film albedo + the sun-through-crest pop. */
vec3 foamShade(FoamSample s, float solid, FoamLight L) {
  // Billows bump the normal (whitewater is lumpy, thin lace lies flat) and shade
  // their creases; thin foam is a bubble film tinted by the water under it, dense
  // foam a bright diffuse white with a little sheen on the bubble tops.
  vec3 fN = normalize(L.n - vec3(s.fg.x, 0.0, s.fg.y) * (0.03 + 0.12 * s.dens));
  float fl = dot(fN, L.sunDir);
  float ao = mix(0.45, 1.0, smoothstep(0.15, 0.75, s.fh));
  vec3 foamAlbedo = mix(L.tint, vec3(0.95), max(solid, smoothstep(0.3, 0.9, s.pat) * 0.6));
  vec3 lit = L.sun * (0.15 + 0.85 * clamp(fl * 0.8 + 0.2, 0.0, 1.0)) * mix(ao, 1.0, 0.4) + L.ambient * 1.1 * ao;
  // Sun behind the crest shines through the thin foam on top.
  lit += L.sun * pow(clamp(dot(L.sunDir, -L.v), 0.0, 1.0), 4.0) * 0.4 * (1.0 - solid);
  vec3 rgb = L.foam.w * foamAlbedo * lit;
  rgb += L.sun * pow(max(dot(fN, L.H), 0.0), 90.0) * 0.5 * smoothstep(0.55, 0.85, s.fh) * solid;
  return rgb;
}

vec4 foamLayer(
  sampler2D tex,
  vec3 world,
  vec3 n,
  vec3 v,
  vec3 H,
  vec3 sunDir,
  vec3 sun,
  vec3 ambient,
  vec4 foam,
  vec3 tint,
  float t,
  FoamField f,
  float footM,
  float lineWidthM,
  float bandMask
) {
  FoamSample s = foamSources(tex, world, t, f);
  if (s.cover <= 0.0) return vec4(0.0);
  float solid = smoothstep(0.2, 0.9, s.dens * (0.55 + 0.7 * s.fh));
  FoamLight L;
  L.n = n;
  L.v = v;
  L.H = H;
  L.sunDir = sunDir;
  L.sun = sun;
  L.ambient = ambient;
  L.foam = foam;
  L.tint = tint;
  vec3 rgb = foamShade(s, solid, L);
  vec4 raw = vec4(rgb, s.cover * mix(0.8, 1.0, solid));
  // Nyquist fade: once one pixel covers a foam crest strip several times, its
  // thin whitewater lines alias into 1-px dashes. Swap the resolved lines for
  // the band's mean coverage: a soft pale band (NOT zero far surf). k = 1 near.
  float k = 1.0 - smoothstep(0.5, 2.0, footM / max(lineWidthM, 1e-4));
  FoamSample ms;
  ms.cover = 0.0;
  ms.pat = 0.8;
  ms.fh = 0.55;
  ms.dens = 0.5;
  ms.fg = vec2(0.0);
  vec3 meanRgb = foamShade(ms, 0.35, L);
  vec4 meanFoam = vec4(meanRgb, 0.20 * bandMask);
  return mix(meanFoam, raw, k);
}
