/* trailBump.glsl - the worn strip's own SURFACE DETAIL: the lit relief of the
 * trodden ground, and the pebbles that ride it. Split out of lib/trail.glsl because
 * a chunk is one concept and trail.glsl is the path's SHAPE (where the strip is, how
 * wide, who gets killed by it); this file is what the tread is MADE of.
 *
 * Inputs: `uTrailBump` (bump height m, feature size m, fade-in m, fade-out m),
 * `uTrailBumpK` (a URL multiplier on the bump height, for variant shots), and the
 * trail's own value noise and speck field, declared here as prototypes so this chunk
 * can be included before lib/trail.glsl, which defines them.
 * Outputs: `trailCoreBump` tips a ground normal, `trailDampPebbles` tints and shades
 * a colour and may tip the same normal. Both are inert when their uniforms are 0,
 * which is every composition but an armed one - so the live field is untouched.
 *
 * Why the relief is a smooth value noise and not the pebble speck field: a finite
 * difference of `trailSpeck` straddles a rotated CELL boundary, whose value jumps,
 * and that jump drew hard dark diagonals across the tread. A smooth field has a
 * slope at every step, so no step size can produce a discontinuity.
 *
 * How to change safely: keep the uniforms zero-by-default, keep the early return
 * first in both functions, and re-shoot the lab plot plate - the live plate must not
 * move by a byte.
 */
uniform vec4 uTrailBump;
uniform float uTrailBumpK;

/* F3 (planner 11:52): damp patches and pebbles, both from LOW-frequency noise, so
 * the strip stops being one clean ribbon: (damp gain, damp metres, pebble gain,
 * pebble metres). All zero with no composition armed, like the other style vecs. */
uniform vec4 uTrailStyle4;
/* F3b (planner 12:12): the pebbles as BODIES, not tint: (stone darkening, normal
 * bump). Both 0 unarmed, like every other trail style number. */
uniform vec2 uTrailPebble;


float trailNoise2(vec2 p);
float trailSpeck(vec2 xz, float cellM);

/** F3: the two things that stop the strip reading as one clean ribbon. Damp
 * patches come from a LOW-frequency noise - wet earth loses warmth and brightness wherever the
 * ground holds water, not only along the edge band, so the term rides the whole strip plus a little of the ground beside it. Pebbles are the same speck as the grit at a coarser cell, strongest in the margin where the worn line gives out and in small random patches over the strip. Both are 0 with no composition armed. */
vec3 trailDampPebbles(vec3 col, vec2 xz, float edge, float margin, inout vec3 nrm) {
  float dp = smoothstep(0.52, 0.9, trailNoise2(xz / max(uTrailStyle4.y, 1.0e-3)));
  vec3 wet = mix(col, vec3(dot(col, vec3(0.5))), 0.6) * 0.7;
  col = mix(col, wet, uTrailStyle4.x * dp * (0.35 + 0.65 * edge));
  float pb = trailSpeck(xz, uTrailStyle4.w);
  float spots = smoothstep(0.55, 0.8, trailNoise2(xz / max(uTrailStyle4.w * 7.0, 1.0e-3)));
  /* F3f step 1: (1 - edge) keeps stones OUT of the border band. The
   * margin carries them; the line between dirt and sward stays paint-free, so nothing
   * angular can stand on the border the user is judging. */
  float peb = clamp(uTrailStyle4.z * pb * (margin + spots * edge) * (1.0 - edge), 0.0, 1.0);
  /* F3b: a stone is not a stain - dark grey body (uTrailPebble.x) with the far edge
   * catching the light, which is what survives at 4-8 m. */
  float stone = smoothstep(0.5, 0.85, pb);
  float rim = clamp(pb - 0.32, 0.0, 1.0) * (1.0 - stone);
  col = mix(col, vec3(dot(col, vec3(0.5))) * uTrailPebble.x, stone * peb);
  col = mix(col, min(col + col, vec3(1.0)), rim * peb * uTrailStyle4.z);
  float e = 0.08; // metres, the step the gradient is measured over
  vec2 g = vec2(trailSpeck(xz + vec2(e, 0.0), uTrailStyle4.w),
                trailSpeck(xz + vec2(0.0, e), uTrailStyle4.w)) - pb;
  /** F3c: the bump is for the SHOULDER only. Tipping the normals of the flat trodden core made them catch the green bounce off the
   * sward - the core of the path measured 10.9 % green pixels against 2.7 % before, which is the same green-floor-on-the-dirt complaint in a new place.
   * Stones in the margin still shade; the walked line keeps its clean dirt normal. */
  /* F3f step 1: DROPPED by measurement (uTrailPebble.y = 0 in config). The gradient is
   * a finite difference of the speck field, and a 0.08 m step crossing a rotated cell
   * boundary JUMPS - that jump is the hard straight dark diagonal and the angular shards
   * saw at the u1 2x crop. A bump needs a mask smooth where it is taken. */
  nrm = normalize(nrm - vec3(g.x, 0.0, g.y) * (uTrailPebble.y * peb * margin) / e);
  return col;
}

/* P2a: the two-octave bump HEIGHT of the strip at a ground point, metres-ish and
 * unitless (only its slope is used). `trailNoise2` is a value noise with quintic
 * interpolation and a 21 degree rotation: smooth EVERYWHERE, which is the whole
 * point - F3f step 1 had to drop the pebble bump because `trailSpeck` is a rotated
 * CELL lattice whose value jumps across a boundary, and the finite difference
 * straddling that jump drew hard dark diagonals. A smooth field has a slope at every
 * step, so no step size can produce a discontinuity. */
float trailBumpH(vec2 xz, float s) {
  return trailNoise2(xz / max(s, 1.0e-3)) * 0.65
       + trailNoise2(xz / max(s * 0.37, 1.0e-3) + 17.0) * 0.35;
}

/** P2a: tip the ground normal by the strip's own relief. `cover` is the dirt's own
 * border, so the bump ends where the dirt ends and never tips the ground under a
 * blade. `viewZ` is metres of view depth (positive, the same number the ground
 * tables use): the relief fades out past `uTrailBump.z..w` because a 2 cm stone is
 * under a pixel by 10 m, where it would only shimmer. Unarmed (gain 0) this returns
 * before touching `nrm`, which is the shipped behaviour. */
void trailCoreBump(vec2 xz, float cover, float viewZ, inout vec3 nrm) {
  float gain = uTrailBump.x * uTrailBumpK;
  if (gain <= 0.0 || cover <= 0.0) return;
  float s = max(uTrailBump.y, 1.0e-3);
  /* the step the slope is measured over: a tenth of the feature, so the slope is the
   * feature's own and not the noise lattice's. */
  float e = s * 0.1;
  float h = trailBumpH(xz, s);
  vec2 g = vec2(trailBumpH(xz + vec2(e, 0.0), s), trailBumpH(xz + vec2(0.0, e), s)) - h;
  float fade = 1.0 - smoothstep(uTrailBump.z, max(uTrailBump.w, uTrailBump.z + 1.0e-3), viewZ);
  nrm = normalize(nrm - vec3(g.x, 0.0, g.y) * (gain * cover * fade) / e);
}

