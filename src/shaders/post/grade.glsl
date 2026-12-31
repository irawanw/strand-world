// grade.glsl - CP1.12: the analytic grade, in LINEAR light, after bloom and
// before the tone curve.
// Purpose: the reference look is not just a curve - the sward sits a little
// desaturated, the shadows are lifted AND cool (the sky lights them) and the
// greens sit a hair toward cyan. All four knobs are analytic so they stay
// measurable: each one has a band in `docs/TUNING.md` and a plate box in
// `tools/realism_cams.json`, and the arm that wins is chosen from those numbers,
// not from taste (planner, R1_light_shadow CP1.12).
// Inputs (arguments, not uniforms - the caller reads REAL_V1.post.grade):
// c - LINEAR radiance (NOT encoded, NOT exposed: exposure is applied inside
// acesFilmic afterwards, so every threshold here is a threshold on scene linear);
// contrast - pivot contrast about 0.18 linear (1 = unchanged);
// sat - saturation multiplier toward luma (1 = unchanged);
// shadowTint - the colour the sky gives a shadow, applied below the tint window;
// tintLo / tintHi - the window's edges in LINEAR luma: full tint at or under lo,
//   none at or over hi (CP1.12: see the finding under Invariants);
// hlDesat - how much the highlights give back toward grey (luma 0.6 -> 1.5);
// greenDeg - rotation of the green axis about grey, in radians.
// Outputs: the graded colour, still linear, still for acesFilmic.
// Invariants (SHADING.md s13, verbatim - the constants are the spec's, not knobs):
// - Identity at (contrast 1, sat 1, tint 1, hlDesat 0, greenDeg 0) for every
//   NON-NEGATIVE input: mix(l, c, 1) = c, and 0.18 * pow(c/0.18, 1) = c. It is
//   NOT identity for a negative input, because pow() clamps the base - so the
//   kill switch is the caller's `mix(c, grade(c), uGradeOn)`, never a set of
//   identity uniforms, and `?rk=GRADE` is byte-identical to CP1.11b.
// - Order is grade -> exposure -> ACES. Grading after ACES would multiply codes
//   the curve has already crushed, and the shadow tint would cool the sun.
// - The highlight window (0.6..1.5) is LINEAR: the sward sits far below it and
//   the sky (2-8 linear) sits inside it, so the highlights desaturate and the sky
//   stays white (grey in, grey out - pinned in postSystem.test.ts).
// - CP1.12 MEASURED FINDING, why the tint window is a config pair and not the
//   spec's 0.0..0.25: with 0.25 the LIT sward (0.135 linear) sits at 54 % inside
//   the window, so the shadow tint cools the sunlit grass almost as much as the
//   shade. No value of shadowTint could then satisfy the brief's cool-shade gate
//   (shade B/G >= lit B/G + 0.05) - the tint cancels on both sides. The window's
//   edges are therefore arguments (config `shadowTintLo`/`Hi`), and the shipped
//   pair brackets the shade rather than the whole mid-tone range.
// How to change safely: this runs at canvas resolution over every pixel inside
// the r:post budget (1.2 ms with bloom, 1920x1080 default quality on a 3060).
// `sat` and `greenDeg` both move the G/R band the c1 sward is gated on
// (1.20-1.40); `contrast` moves p2/p50/p98 together; a `shadowTint` with B < G
// warms the shade and fails the cool-shade gate (shade B/G >= lit B/G + 0.05).

#ifndef STRAND_POST_GRADE
#define STRAND_POST_GRADE

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 hueShift(vec3 c, float a) { // rotation about the grey axis
  const vec3 k = vec3(0.57735);
  float cs = cos(a), sn = sin(a);
  return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}

vec3 grade(vec3 c, float contrast, float sat, vec3 shadowTint, float tintLo, float tintHi,
           float hlDesat, float greenDeg) {
  float l = luma(c);
  c = mix(vec3(l), c, sat);
  c = 0.18 * pow(max(c, vec3(0.0)) / 0.18, vec3(contrast));
  c *= mix(shadowTint, vec3(1.0), smoothstep(tintLo, tintHi, l));
  c = mix(c, vec3(luma(c)), smoothstep(0.6, 1.5, l) * hlDesat);
  float g = clamp((c.g - max(c.r, c.b)) / max(c.g, 1e-3), 0.0, 1.0);
  return mix(c, hueShift(c, radians(greenDeg)), g);
}

#endif
