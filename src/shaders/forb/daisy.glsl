/* forb/daisy.glsl - the OXEYE DAISY head's face: the two petal rings, the floret
 * eye and the far mean. Included by forb.frag.glsl after the varyings and the
 * uDaisy* uniforms. rayGap (the ray/gap wave of any ray pattern) lives here
 * because the daisy was its first user; headAlbedo reads it too.
 * Inputs: the head-card coordinates q/r/th, vSeed, the card's tangent axes
 * vTanA/vTanB, the uDaisy* uniform block (config/forbHeads.ts).
 * Outputs: linear albedo, plus the head's shading normal (dome and droop bend).
 * Invariants: every discard is a silhouette decision - the pixel either belongs
 * to the head or shows the world behind the card; the far-mean mix stays the
 * LAST term, so a new pattern is covered by the distance fade.
 * How to change safely: add a helper rather than growing daisyHead (the length
 * cap), and keep the eye's own fade (discSharp) separate from the petal one -
 * the floret pitch is a fifth of a petal width, so it minifies first. */
/* CARD-ONLY petal shade (round 7): uDaisyCard multiplies the three shared petal
 * numbers INSIDE this chunk, which only the far card includes. The near mesh reads
 * uDaisyJ.x itself in forbHead.frag.glsl, so it never sees these. Identity (1,1,1)
 * reproduces the old card exactly. */
float daisyCardCool() { return uDaisyJ.x * uDaisyCard.x; }
float daisyCardRoot() { return uDaisyI.x * uDaisyCard.y; }
float daisyCardVar() { return uDaisyG.y * uDaisyCard.z; }

/** 0 at a ray/petal centre line, 1 mid-gap (docs/C1V2_FLOWERS.md 2.5). */
float rayGap(float th, float n, float ph) {
  return abs(fract(th * n / 6.2831853 + ph) - 0.5) * 2.0;
}
/** One strap of the daisy's two petal rings (docs/G10_FLOWERS.md): 1 inside
 * the petal, 0 outside; `ring` 0 = front, 1 = the ring behind it at half a
 * step. Writes t (0 root -> 1 tip), lat (0 on the petal axis -> 1 at its edge,
 * in half-widths) and shade (this petal's brightness). Per-petal
 * length/width/angle jitter from hash12(vSeed, k) so no head is a perfect
 * wheel. Ref 06's petals are broad STRAPS: constant width to uDaisyB.x of the
 * length, then a circular cap - half-width = w*sqrt(1-u^2) - which is what
 * reads as a round tip; the root closes over 18 % so the fringe sits on the
 * eye. The back ring is shorter (uDaisyG.x), so the front petals part at the
 * rim and dark gaps show there. */
float daisyStrap(float r, float th, float ring, out float t, out float lat, out float shade) {
  float stepA = 6.2831853 / uDaisyA.x;
  float a = th / stepA + ring * uDaisyA.y;
  float k = floor(a);
  float ang = (a - k - 0.5) * stepA
    + (hash12(vec2(vSeed, k + ring * 57.0)) - 0.5) * uDaisyB.w;
  float tip = (uDaisyB.y + uDaisyB.z * hash12(vec2(vSeed, k + ring * 13.0)))
    * (ring > 0.5 ? uDaisyG.x : 1.0);
  float tc = clamp((r - uDaisyA.z) / max(tip - uDaisyA.z, 1e-4), 0.0, 1.0);
  t = tc;
  float cap = tc < uDaisyB.x ? 1.0
    : sqrt(max(0.0, 1.0 - pow((tc - uDaisyB.x) / max(1.0 - uDaisyB.x, 1e-3), 2.0)));
  float halfW = uDaisyA.w * (1.0 + (hash12(vec2(vSeed, k + ring * 29.0)) - 0.5) * uDaisyC.x)
    * cap * smoothstep(0.0, 0.18, tc);
  lat = abs(ang) * r / max(halfW, 1e-4);
  // straps tilted differently catch different light: that spread, not geometry,
  // is what keeps a single card from reading as a painted plate
  shade = 1.0 - daisyCardVar() * (hash12(vec2(vSeed, k + ring * 91.0)) - 0.5);
  /* a notch cut into the middle of the tip on part of the petals: the tip edge
   * sits at 1 - notch on the strap axis and reaches 1 at its sides, so those
   * tips read cut rather than round. */
  float notch = uDaisyJ.z * step(0.55, hash12(vec2(vSeed, k + ring * 71.0)));
  return step(lat, 1.0) * step(tc, 1.0 - notch * (1e-4 + 1.0 - min(lat, 1.0)));
}
/* One petal's colour: the strap crease, fine lengthwise RIDGES (furrows in
 * grey-blue, crests near white), the cool tone of a petal that turns away, and
 * the root sitting in the disc's shade. Every grey-blue mix is a share of
 * the card-scaled petalCool, so one knob sets how cool the petals go; the ridge term rides
 * ridgeSharp so the folds die out before their pitch aliases. */
vec3 daisyPetalColour(float lat, float t, float shade, float aa) {
  float ridgePitch = 2.0 * uDaisyA.w / max(uDaisyJ.y, 1.0); // uv, across the strap
  float ridgeSharp = 1.0 - clamp(aa / max(ridgePitch * uDaisyG.z, 1e-4), 0.0, 1.0);
  float crest = 1.0 - abs(fract(abs(lat) * uDaisyJ.y) - 0.5) * 2.0; // 1 on a crest
  vec3 col = uDaisyPetal * shade * (1.0 - uDaisyC.w * exp(-pow(lat / max(uDaisyD.x, 1e-3), 2.0)));
  col = mix(col, uDaisyPetalShade * shade, (1.0 - crest) * daisyCardCool() * ridgeSharp);
  col *= 1.0 + crest * daisyCardCool() * 0.35 * ridgeSharp;
  float turn = clamp((1.0 + daisyCardVar() * 0.5 - shade) / max(daisyCardVar(), 1e-3), 0.0, 1.0);
  col = mix(col, uDaisyPetalShade * shade, turn * daisyCardCool() * ridgeSharp);
  float root = daisyCardRoot() * exp(-t * uDaisyI.y);
  col *= 1.0 - root;
  return mix(col, uDaisyPetalShade * shade * (1.0 - root),
    min(root * 3.0, 1.0) * daisyCardCool() * ridgeSharp);
}

/* The floret EYE: golden-angle spiral cells (each ring turned by the golden
 * angle, so the cells line up as spiral arms), a dark rim on every floret, its
 * own grain, the fake dome (top catches the sky, rim turns to shadow), the
 * sun-side shade and the gold band where the outer florets open. `bend` is the
 * dome's normal push out to the rim. Every term rides discSharp so the far mean
 * stays flat. */
vec3 daisyDisc(float r, float th, vec2 q, float discSharp, out float bend) {
  // florets on a golden-angle spiral: each ring of the disc is turned by the
  // golden angle, so the cells line up as spiral arms, and each floret gets
  // a dark edge and its own grain.
  float pitch = uDaisyE.x;
  float ring = floor(r / pitch);
  float ringR = (ring + 0.5) * pitch;
  float fa = mod(th - ring * uDaisyE.y + 3.1415927, 6.2831853) - 3.1415927;
  vec2 g = vec2(fa * ringR / pitch, r / pitch);
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5 - (hash22(cell + vec2(vSeed, 3.0)) - 0.5) * uDaisyE.z;
  float d = length(f);
  float edge = 1.0 - uDaisyE.w * smoothstep(0.32, 0.62, d);
  float grain = 0.86 + 0.28 * hash12(cell + vec2(vSeed, 7.0));
  vec3 col = mix(uDaisyDisc, uDaisyDiscRim,
    smoothstep(uDaisyF.w, 1.0, r / uDaisyD.w)) * edge * grain;
  /* the fake dome: the eye is a button, so its top catches the sky and its rim
   * turns into shadow, and a deep gold-orange band sits where the outer florets
   * open. Both terms ride discSharp so the far mean stays flat. */
  float eye = clamp(r / max(uDaisyD.w, 1e-3), 0.0, 1.0);
  /* the sun side of the disc: the head card faces roughly up, so the sun's
   * azimuth inside the card is near-fixed and the side of the eye that turns
   * away falls into shade - the term that makes a flat disc read raised. */
  float sunAz = dot(normalize(q + vec2(1e-4)), vec2(0.5, 0.75)); // -1..1
  col *= 1.0 + uDaisyH.x * (1.0 - eye * eye) * discSharp;
  col *= 1.0 - uDaisyJ.w * (1.0 - sunAz) * 0.5 * (0.35 + 0.65 * eye) * discSharp;
  col = mix(col, uDaisyRing, uDaisyH.y * smoothstep(uDaisyH.z, uDaisyH.z + 0.12, eye)
    * (1.0 - smoothstep(uDaisyH.w - 0.12, uDaisyH.w, eye)) * discSharp);
  col = mix(uDaisyDisc * uDaisyG.w, col, discSharp);
  bend = uDaisyF.x * pow(r / uDaisyD.w, 2.0); // dome: normal out to the rim
  return col;
}

/* OXEYE DAISY (docs/G12_REFERENCE_PASS.md): two rings of narrow overlapping
 * straps (the back ring at half a step, shaded under the front one) around a
 * raised floret eye at uDaisyD.w. Past uDaisyD.z petal-widths of footprint the
 * pattern fades to the mean: a distant head is a soft dot, never a shimmer. */
vec3 daisyHead(vec2 q, float r, float th, out vec3 headNrm) {
  float aa = max(abs(dFdx(q.x)), abs(dFdy(q.y))); // pixel footprint, uv units
  float sharp = 1.0 - clamp(aa / (uDaisyA.w * uDaisyD.z), 0.0, 1.0);
  if (r > uDaisyB.y + uDaisyB.z) discard; // the head is a disc, not a square
  float tF; float latF; float shF; float tB; float latB; float shB;
  float inFront = daisyStrap(r, th, 0.0, tF, latF, shF);
  float inBack = daisyStrap(r, th, 1.0, tB, latB, shB);
  bool inDisc = r < uDaisyD.w;
  /* The eye needs its OWN far fade: its floret pitch is a fifth of a petal
   * width, so a head at 80-120 px still passes the petal fade above while the
   * florets are already minifying - the dark gaps aliased away and the eye read
   * PALE PEACH where ref 06 shows gold.
   * Past uDaisyG.z pitches the eye is the gap-weighted gold uDaisyG.w. */
  float discSharp = 1.0 - clamp(aa / (uDaisyE.x * uDaisyG.z), 0.0, 1.0);
  /* Past the petal fade the head is one soft dot, so KEEP the disc silhouette
   * instead of the petal gaps: a card whose plane passes through the eye used to
   * draw a dashed white line there, because the gaps between sub-pixel petals
   * still discarded. */
  if (!inDisc && inFront < 0.5 && inBack < 0.5 && sharp > 0.25) discard;
  vec3 col;
  float bend;
  if (inDisc) {
    col = daisyDisc(r, th, q, discSharp, bend);
  } else if (inFront > 0.5) {
    col = daisyPetalColour(latF, tF, shF, aa);
    bend = uDaisyD.y * tF * tF; // the petal droops, so its tip catches the sky
  } else {
    col = daisyPetalColour(latB, tB, shB, aa);
    // the front ring shades the back one where it passes under it
    col *= mix(1.0, uDaisyC.y, 1.0 - smoothstep(0.0, uDaisyC.z, latF - 1.0));
    bend = uDaisyD.y * tB * tB;
  }
  /* the soft collar where the petals meet the eye: the shade the raised disc
   * drops on the fringe, dark and grey-blue, not neutral. */
  float collar = exp(-pow((r - uDaisyD.w) / max(uDaisyF.y, 1e-3), 2.0));
  col *= 1.0 - uDaisyF.z * collar;
  if (!inDisc) col = mix(col, uDaisyPetalShade * 1.15, collar * daisyCardCool() * 1.5 * sharp);
  vec3 tanR = r > 1e-4 ? normalize(vTanA * q.x + vTanB * q.y) : vTanA;
  headNrm = normalize(vNormal + tanR * bend);
  /* The far mean is REGION-weighted: a pixel that is EYE today must fade to the
   * eye's gold, or the distant head loses its centre to the petal cream. */
  vec3 farMean = inDisc ? uDaisyDisc * uDaisyG.w
    : mix(uDaisyDisc, uDaisyPetal, uDaisyMeanMix);
  return mix(farMean, col, sharp);
}
