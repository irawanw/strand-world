/* forb.vert.glsl - build one whole forb (dandelion, daisy or yarrow) per
 * instance: a flat toothed leaf rosette, 1-3 curved stems, a mostly-up
 * head card on a fixed world tilt that leans sunward (M1; the camera nod is a
 * config number now, 0 by default, so heads no longer track the viewer).
 * Nothing about the plant's SHAPE is baked in the CPU: the template carries
 * only (part, index, t, side) and the instance carries place and size, so the
 * same 414-vertex template draws every plant at every size.
 *
 * Spaces: world for everything; the plant's own frame is the GROUND frame
 *   (up = the baked ground normal, east/f2 span the tangent plane), so a
 *   rosette lies flat on a 20 deg slope the way a real one does.
 * Template attributes (constant, built once in forbTemplate.ts):
 *   aPart  0 leaf, 1 stem, 2 head (head k sits on stem k)
 *   aIdx   index within the part (leaf 0..9, stem 0..2, head -> stem 0..2)
 *   aT     0 at the part base, 1 at the tip (head: 0 equator, 1 dome top)
 *   aSide  -1/+1 across the strip (head: the quad's two azimuth edges)
 * Instance attributes (refilled per streaming rebuild):
 *   aXZ    world x,z;  aBase (y, yaw, leafN, stemN) - .x is the ground Y;
 *   aSize  (leafLen, stemH, headD, colourJitter -1..1);
 *   aNrm   ground normal x,z (the CPU stores the normalised gradient);
 *   aSeed  per-plant hash seed (sway phase, leaf-angle jitter)
 * Uniforms (beyond the shared U bundle: key/sky/fog/cloud/wind/time/wet):
 *   uFarFade (farFootM, farM)   the GROW window - the plant shrinks to its
 *     seat (scale 1 -> 0) across it; no screen-door dither (no-pop rule)
 *   uLeafWidth3, uLeafTiltR3/uLeafTiltT3  PER SPECIES (0 dand, 1 daisy, 2
 *     yarrow): width as a fraction of leaf length, and the lay in radians at
 *     root/tip - yarrow stands up, dandelion lies flat (docs/C1V2_FLOWERS.md 2.4)
 *   uStemLeanMin3/uStemLeanRng3/uStemCurve3/uStemWidth3 PER SPECIES: lean off
 *     vertical (min + range rad), tip bend, and stem width in metres (ref 09:
 *     thin, straight, long stems; the dandelion's is thicker than the daisy's)
 *   uHeadNodRad the old camera nod, rad (0 = the card never turns with the
 *     camera); uHeadTiltMin3/Max3 the disc tilt from vertical, uHeadTiltSpreadRad
 *     the spread of its lean azimuth, rad (ref 09: 20-40 deg, random directions)
 *   uSway (per m/s, rate)       stem/leaf bend from windAt()
 *   uLeafCol/uHeadCol/uStemCol  linear albedo; uColourJit, uDryMix, uHeadDryMul
 *   uMinY                       sea foot: below it vKeep = 0
 *   uMacro, uDryRamp            the ground's own dry field (lib/macro.glsl)
 * Outputs: vWorld/vNormal/vUp (root 0 -> head 1)/vColour/vViewZ/vKeep, the
 *   same contract grass.frag.glsl shades; forb.frag.glsl consumes it.
 * Invariants:
 *   - a part whose index is >= the instance's count COLLAPSES to the plant
 *     base (zero-area triangles): the template is the MAX form, thinning never
 *     re-rolls the plant (the B2 identity rule);
 *   - the head is welded to its stem's tip INCLUDING the wind bend, so the
 *     pom never detours away from the stem it sits on;
 *   - a plant is INVISIBLE (scale 0) at uFarFade.y and the streaming window
 *     evicts only past evictM > farM (forbSystem): never out while visible.
 * How to change safely: the tooth profile and part counts here MUST match
 * FORBS_V1.geometry (leafBands, maxLeaves, maxStems, headQuads) - the system
 * builds the template from those numbers and asserts the vertex count. */
#include "lib/horizonRule.glsl"
#include "lib/hash.glsl"
#include "lib/hextile.glsl"
#include "lib/wind.glsl"
#include "lib/macro.glsl"
attribute float aPart;
attribute float aT;
attribute float aSide;
/* The shared plant frame, stem line and head basis (forb/headFrame.glsl, also
 * used by forbHead.vert.glsl so the near head lands exactly on the card head).
 * It reads the attributes declared above, so it comes after them. */
#include "forb/headFrame.glsl"

uniform vec2 uFarFade;
#ifdef HZ_RULE
varying float vHaze; // the horizon rule's haze weight (lib/vegLight.glsl reads it)
#endif
uniform vec3 uLeafWidth3;  // per species: width / leaf length
/** per species: mix the lanceolate envelope toward a full-width strap (dandelion) */
uniform vec3 uLeafFlat3;
uniform vec3 uLeafTiltR3;  // per species: lay at the root, rad
uniform vec3 uLeafTiltT3;  // per species: lay at the tip, rad
uniform vec3 uLeafCol;
uniform vec3 uHeadCol;
uniform vec3 uStemCol;
uniform vec3 uDandStemCol; // round 9 item 2: species 0 only
/** round 6 item 7: per species, how far a stem's normal leans toward the side of
 * its ribbon (0 = the flat strip we had, 1 = a cylinder's side). */
uniform vec3 uStemRound3;
uniform float uColourJit;
uniform float uDryMix;
uniform float uHeadDryMul;
uniform float uMinY;
/* ---- YARROW corymb + DANDELION parasol (docs/G10_FLOWERS.md) ----
 * uBunches3 is how many head cards a species draws (the template maximum is
 * uHeadQuads, declared in forb/headFrame.glsl). uYarrowLayout = (centre spread,
 * golden angle, bunch card radius, depth step) as fractions of the head radius
 * except the angle;
 * uYarrowTiltJitRad extra per-bunch tilt, uYarrowDome the rim droop, uYarrowDomeTilt
 * how far the rim faces tip outward. uDandParasol = (rim drop, underside shade). */
uniform vec3 uBunches3;
uniform vec4 uYarrowLayout;
uniform float uYarrowTiltJitRad;
uniform float uYarrowDome;
uniform float uYarrowDomeTilt;
uniform vec2 uDandParasol; // (rim drop of the parasol, underside shade)
/* GRASS PLUME (R2 CP2.7): (card width m, card height m, swayK, spare) -
 * config/grass/plume.ts via forbUniforms.plumeUniforms(). */
uniform vec4 uPlumeA;
// AGL fade: raising the camera wilts the field DOWN into the turf (a shrink).
uniform float uAglFade;
// ?dandbg=1 probe: forces plausible sizes, x2 the rosette, x10 the POM RADIUS
// and paints heads magenta - separates "upload dead" from "look buried".

varying vec3 vWorld;
varying vec3 vNormal;
varying float vUp;
varying vec3 vColour;
varying float vViewZ;
varying float vKeep;
/* vUv drives the fragment silhouettes, vPart selects the branch. */
varying vec2 vUv;
varying float vPart;
varying float vSpecies;
varying float vSeed;
/* the head card's in-plane axes (world); forb.frag.glsl bends the shading
 * normal along them for the disc dome and the drooping petal tips. */
varying vec3 vTanA;
varying vec3 vTanB;
/* which bunch card of the stem this vertex is on (0 for a single-card head). */
varying float vBunch;
/* the PLANT's camera distance (xz): forb.frag.glsl uses it to hand the head
 * over to the near-head mesh (forbHead.*.glsl) on the same dither the mesh
 * fades in on, so the two never draw the head twice or not at all. */
varying float vHeadDist;
/* headPart writes the head's uv (card plane; flat disc radii for the parasol). */
vec2 headUv;

/** Leaf: a toothed strip lying on the ground, tip lifting. */
void leafPart(Frame f, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col, inout float alive) {
  alive = step(aIdx, aBase.z - 1.0);
  float ang = aBase.y + aIdx * 6.2831853 / max(aBase.z, 1.0) +
    (hash12(vec2(plantKey(), aIdx + 7.0)) - 0.5) * 0.35;
  vec3 flatDir = cos(ang) * f.east + sin(ang) * f.f2;
  float e = mix(
    speciesPick(uLeafTiltR3, f.sp), speciesPick(uLeafTiltT3, f.sp), aT * aT
  );
  vec3 dir = normalize(cos(e) * flatDir + sin(e) * f.up);
  vec3 across = normalize(cross(f.up, flatDir));
  /* (docs 2.4): the vertex strip is the smooth MAX envelope -
   * lanceolate profile (widest near 40% of the length, pointed root and
   * tip). The species edge (teeth / crenate / feather) is carved by the
   * FRAGMENT inside it, so the silhouette has no vertex-band stair-steps. */
  /* uLeafFlat3 PER SPECIES mixes that profile toward a full-width strap: the
   * dandelion's runcinate edge has lobes out to t 0.85 and an arrowhead beyond, and
   * the sine is already down to 0.46 of its width there, so the carve would CLIP.
   * The dandelion's own carve makes its pointed tip. */
  float wLeaf = speciesPick(uLeafWidth3, f.sp) * f.sz.x *
    mix(0.15 + 0.85 * sin(3.14159 * pow(aT, 0.75)), 1.0,
        speciesPick(uLeafFlat3, f.sp));
  p = f.base + dir * (f.sz.x * aT) + across * (wLeaf * aSide);
  p += f.bendDir * (f.sway * aT * aT * f.sz.x * 0.35);
  // Soft V-fold across the width: the margin normals roll hard toward
  // +/-`across` (0.7 = ~35 deg at the edge; 0.35 measured still-flat at
  // 1.2 m in s4_c45), so the leaf shades ACROSS itself - three values per
  // blade - instead of one flat paper value.
  n = normalize(cross(dir, across) - across * aSide * 0.7);
  vup = aT;
  col = uLeafCol;
}

/** Stem: a thin TAPERED strip, leaning and curving. */
void stemPart(Frame f, Stem s, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col, inout float alive) {
  alive = step(stemIndex(), aBase.w - 1.0);
  // (1 - 0.5*aT): 6 mm at the root, 3 mm at the tip - a stalk, not a stick
  p = s.base + s.dirS * (s.h * aT) + f.bendDir * (s.tipBend * pow(aT, 1.6)) +
    s.across * (speciesPick(uStemWidth3, f.sp) * aSide * (1.0 - 0.5 * aT));
  n = normalize(cross(s.dirS, s.across));
  /* round 6 item 7: a stem is ONE flat ribbon, so that single normal is the same
   * across its whole width - flat and saturated seen from above, pale and banded
   * from the side where the key grazes it. Lean the normal toward the SIDE of the
   * strip this vertex is on, which is what a CYLINDER of the same width would
   * have; uStemRound3 is per species (only the thick dandelion scape shows it). */
  n = normalize(mix(n, s.across * aSide, speciesPick(uStemRound3, f.sp)));
  vup = 0.75 + 0.25 * aT;
  col = f.sp < 0.5 ? uDandStemCol : uStemCol; // round 9 item 2
}

/** DANDELION PARASOL (ref 09: rays fan down from a raised centre to a ragged
 * fringe). The 4 head slots are the 4 SECTORS of a shallow pyramid: aT=0 collapses
 * to the apex (half a drop OVER the stem tip), aT=1 is the rim at the sector angle
 * +- 45 deg, sqrt(2) head-radi out. headUv is the flat disc position in head radii,
 * one field for all sectors, so the frag paints ONE round head with no sector seam. */
void parasolHead(Frame f, Stem s, vec3 faceN, vec3 tA, vec3 tB, float si, float bunch,
    float nBunch, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col) {
  float sec = bunch * 1.5707963 + hash12(vec2(plantKey(), si + 91.0)) * 6.2831853;
  vec2 disc = vec2(cos(sec + aSide * 0.7853981), sin(sec + aSide * 0.7853981)) * (1.4142135 * aT);
  float R = f.sz.z * 0.5 * mix(1.0, 10.0, uDbg);
  p = s.tip + (tA * disc.x + tB * disc.y) * R + faceN * (R * uDandParasol.x * (0.5 - aT - aT * aT));
  /* the sector face tips OUTWARD by the drop's slope: the sun rakes the rays */
  n = normalize(faceN + (tA * cos(sec) + tB * sin(sec)) * (2.0 * uDandParasol.x));
  headUv = disc;
  vTanA = tA;
  vTanB = tB;
  vBunch = si * nBunch + bunch;
  vup = 1.0;
  col = mix(uHeadCol, vec3(1.0, 0.0, 1.0), uDbg);
}

/** GRASS PLUME (sp 4, R2 CP2.7, docs/realism/R2_grass.md): NO near mesh and no
 * disc - the head is TWO crossed cards of the baked seed-spike texture (the frag
 * paints them, forb/plume.glsl), standing ON the stem tip like every other head.
 * The pair's bearing is one hash per plant; the two cards stay perpendicular
 * (bunch adds a quarter turn). The spike swings WIDER than the stem by
 * grass.plume.swayK - the brief's "moves more than the blades" - as an extra
 * tip offset the stem's own bend does not carry. uv is the plain 0..1 card uv. */
void plumePart(Frame f, Stem s, float si, float bunch, inout vec3 p, inout vec3 n,
  inout float vup, inout vec3 col) {
  float j = si * 2.0 + bunch;
  float th = hash12(vec2(plantKey(), j + 41.0)) * 3.1415927 + bunch * 1.5707963;
  vec3 hN = f.east * cos(th) + f.f2 * sin(th); // the card's normal direction
  vec3 hT = f.east * cos(th + 1.5707963) + f.f2 * sin(th + 1.5707963);
  vec2 uv = vec2(aSide * 0.5 + 0.5, aT);
  headUv = uv;
  p = s.tip + hT * ((uv.x - 0.5) * uPlumeA.x) + f.up * (uv.y * uPlumeA.y)
    + f.bendDir * (f.sway * s.h * (uPlumeA.z - 1.0) * uv.y);
  n = hN;
  vTanA = hN;
  vTanB = f.up;
  vBunch = j;
  vup = 1.0;
  col = mix(uHeadCol, vec3(1.0, 0.0, 1.0), uDbg);
}

/** Head: the card (dandelion: the 4-sector parasol) welded to the stem's tip -
 * the SAME tip the strip draws. A daisy disc tilts 20-40 deg from vertical in a
 * random direction (ref 09) and never turns with the camera. */
void headPart(Frame f, Stem s, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col, inout float alive) {
  float si = stemIndex();
  float bunch = aIdx - si * uHeadQuads;
  /* A POPPY (sp 3) draws ONE head card: speciesPick() hands sp >= 1.5 the yarrow's
   * component, and the yarrow's is 5 (a corymb). Everything else about the poppy's
   * plant form deliberately wears the yarrow's numbers - see forbUniforms.ts.
   * A PLUME (sp 4) draws TWO crossed cards (CP2.7, its own branch below). */
  float nBunch = f.sp > 3.5 ? 2.0 : f.sp > 2.5 ? 1.0 : max(speciesPick(uBunches3, f.sp), 1.0);
  /* A yarrow draws nBunch bunch cards on its stem; a one-card species collapses
   * the spare slots to zero area (the B2 identity rule: a slot never moves). */
  float multi = step(1.5, nBunch);
  alive = step(si, aBase.w - 1.0) * step(bunch, nBunch - 0.5);
  /* M1b (docs/G10_FLOWERS.md ref 09): the disc's fixed world tilt and its
   * in-plane axes come from the shared headFrame() (forb/headFrame.glsl). The
   * near-head mesh calls the same function, so its geometry lands exactly where
   * this card sits - that alignment is the reason the function is shared. */
  HeadFrame hf = headFrame(f, s);
  vec3 faceN = hf.faceN;
  vec3 tA = hf.tA;
  vec3 tB = hf.tB;
  /* DANDELION PARASOL (ref 09): the 4 head slots become the 4 sectors of a
   * shallow pyramid - see parasolHead. Daisy and yarrow keep the card below. */
  /* Single-exit: the GLSL->TSL transpiler cannot honour an early `return` inside
   * an `if`. The three branches are mutually exclusive, so the WebGL image is
   * byte-identical and the generated WebGPU stage lands on the same card. */
  if (f.sp < 0.5) {
    parasolHead(f, s, faceN, tA, tB, si, bunch, nBunch, p, n, vup, col);
  } else if (f.sp > 3.5) {
    plumePart(f, s, si, bunch, p, n, vup, col);
  } else {
  /* M2 CORYMB: the yarrow head is a level MASS of small bunches on a golden-angle
   * spiral, stepped along faceN - the depth step reads as separate buttons. */
  float j = si * nBunch + bunch; // a clump's bunches never share a hash
  float offA = j * uYarrowLayout.y;
  vec3 offDir = tA * cos(offA) + tB * sin(offA);
  float rr = multi * sqrt((j + 0.5) / nBunch);
  vec3 centre = s.tip
    + offDir * (uYarrowLayout.x * rr)
    + faceN * (uYarrowLayout.w * multi * (hash12(vec2(plantKey(), j + 71.0)) - 0.5)
      /* the corymb is a flat-topped DOME: the middle bunch rises, the rim droops. */
      + uYarrowDome * multi * (0.25 - rr * rr) * f.sz.z * 0.5);
  /* the rim bunches tip OUTWARD (uYarrowDomeTilt = tangent) or the mass is edge-on */
  vec3 bunchN = normalize(faceN
    + offDir * (rr * uYarrowDomeTilt)
    + (tA * cos(offA + 1.5707963) + tB * sin(offA + 1.5707963))
      * (uYarrowTiltJitRad * multi * (hash12(vec2(plantKey(), j + 13.0)) - 0.5)));
  vec3 bA = normalize(cross(bunchN, abs(bunchN.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 bB = cross(bunchN, bA);
  // ?dandbg=1 inflates the card x10 - the probe keeps its old meaning.
  float r = f.sz.z * 0.5 * mix(1.0, 10.0, uDbg)
    * mix(1.0, uYarrowLayout.z, multi);
  vec2 uv = vec2(aSide, aT * 2.0 - 1.0);
  headUv = uv;
  p = centre + (bA * uv.x + bB * uv.y) * r + bunchN * 0.002;
  n = bunchN;
  vTanA = bA;
  vTanB = bB;
  vBunch = j;
  vup = 1.0;
  col = mix(uHeadCol, vec3(1.0, 0.0, 1.0), uDbg);
  }
}

/* main() far-edge note: no-pop grow-in - the plant SHRINKS to its ground seat over the
 * last metres (farFootM -> farM) and re-GROWS as the camera closes, a per-element scale,
 * not a screen-door dither; uAglFade folds into the same factor and zero-area triangles
 * at grow = 0 are dropped by the rasteriser. Under HZ_RULE (`?hz=1`, lod/horizonRule.ts)
 * there is no shrink: the plant keeps its shape and sinks over the far band, hazing
 * first; uAglFade (fly height) still scales it. */
void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, aT);
  vec3 p = f.base;
  vec3 n = f.up;
  vec3 col = uLeafCol;
  float vup = 0.0;
  float alive = 1.0;
  if (aPart < 0.5) leafPart(f, p, n, vup, col, alive);
  else if (aPart < 1.5) stemPart(f, s, p, n, vup, col, alive);
  else headPart(f, s, p, n, vup, col, alive);
  // only the head needs the in-plane basis; the rest get a safe copy
  if (aPart < 1.5) {
    vTanA = n;
    vTanB = n;
    vBunch = 0.0;
  }

  // A collapsed part shrinks to the base point: zero-area triangles are
  // dropped by the rasteriser, and the identity (aIdx -> slot) never moves.
  p = mix(f.base, p, alive);
  n = mix(f.up, n, alive);
  // ?dandbg=1: x2 the rosette and the stems about the base point (heads keep
  // their own place and inflate instead - see above).
  if (aPart < 1.5) p = f.base + (p - f.base) * mix(1.0, 2.0, uDbg);

  float d = distance(aXZ, cameraPosition.xz);
  vHeadDist = d;
  // the far edge: grow-in (see the header note on main), or the horizon rule
#ifdef HZ_RULE
  vec2 hz = hzLeave(aXZ, d, uFarFade.y, uFarFade.y - uFarFade.x);
  p = mix(vec3(aXZ.x, aBase.x, aXZ.y), p, uAglFade);
  p.y -= hz.x * HZ_FLOWER_SINK;
  vHaze = hz.y;
  vKeep = aBase.x >= uMinY && hz.x < 1.0 ? 1.0 : 0.0;
#else
  float grow = (1.0 - smoothstep(uFarFade.x, uFarFade.y, d)) * uAglFade;
  p = mix(vec3(aXZ.x, aBase.x, aXZ.y), p, grow); // the ground seat (x, groundY, z)
  vKeep = aBase.x >= uMinY ? 1.0 : 0.0;
#endif

  // The plant wears the ground's own dry field (lib/macro.glsl), the same
  // ramp the blades use: a dry meadow wilts the leaves with the sward. The
  // HEAD is a flower - it keeps its colour (fc8: near poms in a dry patch
  // wilted into the grass and the foreground read as zero heads), so the
  // head wears only uHeadDryMul of the wilt.
  float dry = smoothstep(uDryRamp.x, uDryRamp.y, groundMacro(aXZ).y);
  float wilt = dry * uDryMix * (aPart < 1.5 ? 1.0 : uHeadDryMul);
  vec3 wilted = mix(col, col * vec3(0.62, 0.66, 0.45) + vec3(0.05, 0.045, 0.02), wilt);
  vColour = wilted * (1.0 + uColourJit * f.sz.w);

  vec4 world = vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal = n;
  vUp = vup;
  /* varyings for the fragment silhouettes (docs 2.5): the head takes the uv
   * headPart wrote; leaves carry (t, side). aSeed PACKS species + seed. */
  vUv = aPart > 1.5 ? headUv : vec2(aT, aSide);
  vPart = aPart;
  vSpecies = floor(aSeed);
  vSeed = fract(aSeed);
  vec4 mv = viewMatrix * world;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
