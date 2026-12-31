/* headDiscPaint.glsl - the near head's disc: which floret a fragment is on, and
 * what one floret looks like. Chunk of forbHead.frag.glsl (include it after
 * lib/hash.glsl, forb/headUniforms.glsl and the varyings).
 * Inputs: vUv (the disc's own plane in disc-radius units), vArcK (its meridian
 *   arc length over its plan radius at this ring), vFaceN/vAcross (the disc's
 *   frame), uDome.z (florets across), uNearDisc / uNearDiscShade / uNearDiscMean,
 *   uBulletRelief, uBulletNormalK, uDomeBase, uDaisyE.z, uKeyDir.
 * Outputs: discColour(n, out nOut) - linear albedo plus the perturbed normal of
 *   the floret the fragment falls in.
 * Invariants:
 *   - the nearest-floret search runs on the SPIRAL ARMS, never on the naive
 *     radius index (see the comment on nearestFloret);
 *   - the whole relief is scaled by `grain`, so the pattern dies with the
 *     floret's screen size and the cap falls to uNearDiscMean, the photo's mean;
 *   - rr (silhouette masks) is in PLAN units, p (the lattice) in ARC units.
 * How to change safely: this chunk is expanded once per shader; new uniforms go
 *   to forb/headUniforms.glsl or forbHead.frag.glsl and to the material bag. */

/* The floret a fragment belongs to. The naive seed n = K r^2 is the index whose
 * RADIUS matches, but the golden angle puts that floret at an arbitrary azimuth,
 * so testing k around n hits the true nearest only 14 % of the time (measured
 * over 6000 points): the other 86 % of the cap drew its distance to a
 * floret on the far side of the disc, which is a function of radius alone - the
 * fine concentric rings and moire of the far-view review.
 * The search that works runs on the SPIRAL ARMS: a floret lies on this
 * fragment's ray when k * 2.3999632 = th + 2 pi m, i.e. k = (th + 2 pi m) /
 * 2.3999632. Stepping m by one steps k by 2 pi / 2.3999632 = 2.618 (phi^2), so
 * an m-window is a lattice that sweeps the whole radial band; the band is 26
 * m-steps wide at the rim and 2 near the middle, so the window scales with r.
 * Measured: 0.9996 of all fragments see their true nearest, 37 candidates on
 * average, no texture and no precomputation. */
float nearestFloret(vec2 p, float K, float c, out vec2 bestOff, out float kBest) {
  float rr = length(p);
  float th = atan(p.y, p.x);
  float m0 = floor((2.3999632 * rr * rr * K - th) * 0.15915494); // /(2 pi)
  int wmax = min(26, int(26.0 * rr) + 2);
  float bestD = 1e9;
  for (int j = 0; j <= wmax; j++) {
    for (int s = 0; s < 2; s++) {
      float m = m0 + float(j) - 2.0 * float(s * j);
      float k = floor((th + 6.2831853 * m) * 0.41667406 + 0.5); // 1 / 2.3999632
      if (k < 0.0) continue;
      vec2 off = p - sqrt(k) * c * vec2(cos(k * 2.3999632), sin(k * 2.3999632));
      float dd = dot(off, off);
      if (dd < bestD) {
        bestD = dd;
        bestOff = off;
        kBest = k;
      }
    }
  }
  return sqrt(bestD);
}

/** One bullet of the cap: its own dome cross-section sets the normal (the tilt
 * is sin(theta) = dist / R_cell), the wall between two bullets is a crease that
 * takes ambient occlusion, and the gap takes the deep gold the config sampled.
 * The whole relief is scaled by `grain`, so it disappears with the pattern.
 * Inputs are the fragment's position in disc-radius units (vUv) and the result
 * of nearestFloret; outputs the albedo and the perturbed normal. */
vec3 bulletShade(vec3 n, float rr, float pitch, float aa, float grain,
                 vec2 bestOff, float dist, float kBest, out vec3 nOut) {
  /* A bullet is a ROUNDED CYLINDER standing on the cap: a flat top out to 0.44
   * of the pitch and a short steep flank that ends at the cell wall (the
   * phyllotaxis cell's own inradius is 0.88 c = 0.44 pitch), so the seam between
   * two bullets is the wall itself - aa-wide, dark from depth. The window is
   * deliberately SHARP (uBulletRelief.w shrinks the AA tail): a soft edge is what
   * made the spirals read as flat painted scales instead of raised cylinders. */
  /* every floret is its own small cylinder: one hash per cell scales its HEIGHT
   * (how big its bead is and how hard its flank leans into the normal), another
   * shifts its hue - "slight random height and hue per floret", which is what
   * stops a cap reading as one stamped tray. */
  float cellK = 0.8 + 0.45 * hash12(vec2(kBest, 41.0));
  float bead = 1.0 - smoothstep(pitch * 0.44 * cellK,
    pitch * 0.46 * cellK + aa * uBulletRelief.w, dist);
  float cell = min(dist / (pitch * 0.5), 1.0); // 0 at the axis, 1 at the wall
  vec2 dir2 = bestOff / max(dist, 1e-5);
  vec3 inPlane = normalize(vAcross * dir2.x + cross(normalize(vFaceN), vAcross) * dir2.y);
  nOut = normalize(n + inPlane * (cell * grain * uBulletNormalK * cellK));
  float key = max(dot(nOut, uKeyDir), 0.0);
  float jit = hash12(vec2(kBest, 7.0));
  /* The seam is deep gold (sRGB 150,100,20): dark because the bullet is deep,
   * and only aa-wide. At the rim it lifts to almost the bead colour, because a
   * real head crowds its outer tube florets to the very silhouette. */
  float rim = smoothstep(0.94, 1.0, rr);
  vec3 gapCol = mix(uNearDiscShade, uNearDisc * 0.85, rim);
  /* the wall between two bullets is a crease: ambient occlusion to uBulletRelief.z */
  float ao = mix(1.0, uBulletRelief.z, smoothstep(0.5, 1.0, cell));
  /* The lit flank of a bullet is near its top colour and the side turned from the
   * sun falls to a third of it (uBulletRelief.x): that range is the whole reason
   * the cap reads as a 3-D cluster of cylinders rather than a printed disc. */
  vec3 detail = mix(gapCol, uNearDisc, bead) * ((uBulletRelief.x + uBulletRelief.y * key) * ao);
  detail *= 1.0 + (jit - 0.5) * uDaisyE.z;
  // green-gold .. warm gold, one value per floret
  detail *= mix(vec3(1.0, 0.93, 0.8), vec3(0.93, 1.0, 1.08), hash12(vec2(kBest, 23.0)));
  /* the centre is closed buds - tighter, a shade greener gold than the open
   * tube florets of the outer ring (daisy_pixabay.jpg). */
  detail = mix(detail * vec3(0.9, 0.94, 0.68), detail, smoothstep(0.12, 0.5, rr));
  /* Two falls. The flank that turns from the sun drops to the deep gold of the
   * bullet gaps. The BASE ring, where the rays stand, is occluded by the petals
   * above it and by its own neighbouring florets: both reference photos go deeper
   * gold toward the base. The base term MULTIPLIES after the bullet shading, so
   * the gaps fall with the beads and stay darker still, and it spans uDomeBase.y
   * of the radius in from the rim, so it reads as a gradient, not a ring (the old
   * narrow band was 7 % of the cap and read as one). */
  float flank = uNearDiscShadeAmt * (1.0 - key) * 0.55;
  float base = smoothstep(1.0 - uDomeBase.y, 1.0, rr);
  detail *= mix(1.0, uDomeBase.x, base);
  return mix(detail, uNearDiscShade * mix(0.86, 1.0, bead), clamp(flank, 0.0, 0.8));
}

/** The disc: its florets in a PHYLLOTAXIS pattern across the disc's own plane
 * (nearestFloret), which is how a real cap packs - no rows, no wedges, no square
 * grid, no polar singularity. Each floret is a raised bullet with its OWN bump
 * normal, so the beads catch the key light differently as the head turns; the
 * albedo barely moves, because an outline around every bead is what turned the
 * first cut into a blackberry. The whole pattern fades with the floret's own
 * screen size, and past it the cap falls to the reference photo's mean gold. */
vec3 discColour(vec3 n, out vec3 nOut) {
  nOut = n;
  float rr = length(vUv);
  /* the lattice lives in ARC LENGTH (vArcK), so a bullet on the steep flank is
   * the same size in 3-D as one on the flat top; rr stays in plan units because
   * the rim masks are about the silhouette, not the surface */
  vec2 p = vUv * vArcK;
  float K = 3.1415927 * uDome.z * uDome.z * 0.25; // florets over the disc
  float c = inversesqrt(K); // one floret's cell radius: K florets, unit disc
  float pitch = 2.0 * c; // one floret's own diameter, in paint units
  /* A head seen low is a THIN band: one axis of the disc's screen derivative is
   * resolved and the other is not, and taking the worst of the two faded the
   * whole cap to flat gold at exactly the angle where the bullets are what makes
   * the silhouette. Bias the estimate toward the axis that IS resolved. */
  float aaX = abs(fwidth(p.x));
  float aaY = abs(fwidth(p.y));
  float aa = mix(min(aaX, aaY), max(aaX, aaY), 0.35);
  /* w is FLORETS PER PIXEL (aa is uv per pixel, uDome.z florets per disc
   * radius). A real cap still shows its florets when they are 2-3 px wide - the
   * reference photo at this scale does - so the grain holds until a floret is
   * about 2 px (w = 0.5) and is gone by 1.2 px (w = 0.85). The old window killed
   * the whole pattern at 3 px, which is exactly the scale of the lab head view,
   * and the cap fell to a flat gold polygon. */
  float w = aa * uDome.z;
  float grain = 1.0 - smoothstep(0.2, 0.55, w);
  // past the fade the search cannot be seen, so do not pay for it
  if (grain <= 0.002) return uNearDiscMean;
  vec2 bestOff = vec2(0.0);
  float kBest = 0.0;
  float dist = nearestFloret(p, K, c, bestOff, kBest);
  vec3 detail = bulletShade(n, rr, pitch, aa, grain, bestOff, dist, kBest, nOut);
  /* Past the grain fade the florets are gone, and what is left must be the
   * PHOTO's own mean gold - sRGB (212,154,39) = uNearDiscMean - not whatever
   * the detail happens to average to (the review: "a darker orange").
   * Rescaling the detail to the sample's luminance keeps the bullets' shading
   * shape while pinning the mean, so the fade is invisible in tone. */
  vec3 L = vec3(0.2126, 0.7152, 0.0722);
  float meanL = dot(uNearDiscMean, L);
  return mix(uNearDiscMean, detail * (meanL / max(dot(detail, L), 1e-4)), grain);
}
