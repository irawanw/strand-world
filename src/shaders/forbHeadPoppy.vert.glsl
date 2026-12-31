/* forbHeadPoppy.vert.glsl - place the real-geometry POPPY head
 * (nearHeadPoppyGeometry.ts) on a live forb instance, welded to the same stem tip the
 * far card's head occupies.
 *
 * The shape is docs/G13_HABITAT.md 7 "A1 poppy": four broad obovate petals in a shallow
 * bowl, a ring of dark stamens, an urn ovary with a flat stigma crown, and one pale
 * hairy bud nodding on a crook.
 * Spaces: world for the output; the template's own head frame (plane XY, +Z the head's
 *   axis, unit = head radius), mapped by headFrame()/makeStem() from
 *   shaders/forb/headFrame.glsl - the very functions the card and the other near heads
 *   use, so the hand-over cannot move the head.
 * Per-instance attributes: the forb instance block (aXZ, aBase, aSize, aNrm, aSeed,
 *   aIdx), identical to the card's.
 * Per-vertex attributes are PACKED to the yarrow's seven slots (position, aStrap,
 *   aCard, aCentre, aNormal, aMisc, aRK) - the draw sits at ANGLE's 16-attribute
 *   ceiling and the yarrow already failed to LINK at eight.
 *   aRK = (rim 0..1 along the part, distance from the head axis, height in head units,
 *   kind), kind 0 petal, 1 stamen, 2 ovary, 3 stigma crown, 4 bud, 5 crook;
 *   aMisc = (part size, part azimuth, part index, shade); aCard = the part's own
 *   (u -1..1 across, t 0..1 base to tip), except the stigma crown, whose aCard is
 *   (cos, sin) of its own ring angle so the fragment shader can paint 8-12 rays.
 * The builder bakes the SURFACE and this file does the ARRANGEMENT: every part is
 * baked unshifted toward +Y and turned here by aMisc.y + the plant's own yaw, which is
 * how a per-plant azimuth jitter exists without an eighth attribute.
 * Uniforms (beyond the shared U bundle headFrame.glsl declares):
 *   uFade (fromM, toM)   the cross-dissolve band with the far card
 *   uActive              armed flag x AGL fade: 0 hides the whole draw
 *   uJit (yawRad, seatJitter, azJitterRad, sizeJitter)  the per-plant spread, mean 0
 *   uBud                 1 shows the bud and its crook, 0 collapses them
 * Outputs (varyings): vWorld/vNormal/vViewZ (headPlace), vCard, vKeep, vShade, vKind,
 *   vRnd (this part's hash, so the blotch and the fuzz differ per part, not per pixel),
 *   vRadial.
 * Invariants: a hidden bud COLLAPSES to the head's seat (zero-area triangles) rather
 *   than being discarded, so the draw stays one call; the hash keys (plantKey x aStrap)
 *   drive every jitter, so nothing moves between frames.
 * How to change safely: this file and nearHeadPoppyGeometry.ts are the same lines -
 *   the builder bakes the unturned surface, this file turns it. */
#include "forb/headAttribs.glsl"

varying vec2 vCard;
varying float vShade;
varying float vKind;
varying float vRnd;
varying vec3 vRadial;
varying float vKeep;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ;

uniform vec2 uFade;
uniform float uActive;
uniform float uMinY;
uniform vec4 uJit;
uniform float uBud;

#include "forb/headVert.glsl"
void main() {
  /* one plant hash first: every jitter below is drawn from it, so nothing re-rolls */
  float pk = plantKey();
  float h1 = hash12(vec2(pk, 1.9));
  float h2 = hash12(vec2(pk, 7.3));
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  float kind = aRK.w; // 0 petal, 1 stamen, 2 ovary, 3 crown, 4 bud, 5 crook
  vKind = kind;
  vShade = aMisc.w;
  vCard = aCard;
  vRadial = aRK.xyz;
  vRnd = hash12(vec2(pk, aStrap * 0.53 + 2.1));

  /* one yaw for the whole head, then a small azimuth jitter per part: the photo's
   * petals are not a cross and its stamens are not evenly spaced */
  float yaw = (h1 - 0.5) * 2.0 * uJit.x;
  float az = aMisc.y + yaw + (vRnd - 0.5) * uJit.z;
  float ca = cos(az);
  float sa = sin(az);
  float size = 1.0 + (h2 - 0.5) * uJit.w;
  /* the bud and its crook (kinds 4, 5) collapse onto the seat when uBud is 0 */
  float keep = mix(1.0, step(0.5, uBud), step(3.5, kind));

  vec3 lp = turnZ(position, ca, sa) * size;
  lp.z += (h1 - 0.5) * uJit.y;
  vec3 ln = turnZ(normalize(aNormal), ca, sa);
  lp *= keep;

  vec3 wp = s.tip + (hf.tA * lp.x + hf.tB * lp.y + hf.faceN * lp.z) * r;
  vec3 wn = normalize(hf.tA * ln.x + hf.tB * ln.y + hf.faceN * ln.z);
  /* the stigma crown is a flat disc capping the urn, and the shared grid builder winds
   * it toward the cup: lit on its baked normal it read as a black hole in the middle of
   * the head, so the crown is lit on the head's own facing axis (kind 3 only) */
  wn = normalize(mix(wn, hf.faceN, step(2.5, kind) * step(kind, 3.5)));
  /* the same gate the card wears: alive x armed x the distance fade */
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, distance(aXZ, cameraPosition.xz)));
  headPlace(wp, wn);
}
