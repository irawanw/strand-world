/* forbHeadYarrow.vert.glsl - place the real-geometry yarrow cluster
 * (nearHeadYarrowGeometry.ts) on a live forb instance, welded to the same stem tip
 * the far card's head occupies.
 *
 * The shape is docs/G12_REFERENCE_PASS.md "Yarrow: the build brief", round 1: 3 to 6
 * lumpy domes of countable florets, each floret ONE quad whose petals the fragment
 * shader carves, plus the thin pedicels that fan under the cluster.
 * Spaces: world for the output; the template's own head frame (plane XY, +Z the
 *   head's axis, unit = head radius), mapped by headFrame()/makeStem() from
 *   shaders/forb/headFrame.glsl - the very functions the card and the other near
 *   heads use, so the hand-over cannot move the cluster.
 * Per-instance attributes: the forb instance block (aXZ, aBase, aSize, aNrm, aSeed,
 *   aIdx), identical to the card's.
 * Per-vertex attributes are PACKED - the draw sits at ANGLE's 16-attribute ceiling
 *   (round 2's extra attribute made the program fail to LINK, which the link guard
 *   caught): aRK = (rim 0..1, axis distance 0..1, height in head units, kind), where
 *   kind is 0 floret, 1 pedicel, 2 under-layer floret, and aCard = (u, t).
 *   Also: aStrap
 *   (the floret's or pedicel's index - the hash key); aCentre/aNormal the floret's own frame in head
 *   units, aMisc = (size, in-plane rot, dome index, shade),
 *   aRadial = (rim 0..1, distance from the cluster axis 0..1, height in head units) -
 *   the three the fragment shader needs to darken the rim, shade the core and keep
 *   the top lit.
 * Uniforms (beyond the shared U bundle headFrame.glsl declares):
  *   uFace                how far a floret's normal is mixed toward the camera
 *   uFade (fromM, toM)   the cross-dissolve band with the far card
 *   uActive              armed flag x AGL fade: 0 hides the whole draw
 *   uDomes (min, max, -, -)  how many of the baked domes this plant keeps
 *   uJit (yawRad, posJitter, rotJitter, sizeJitter)  the per-plant spread, mean 0
 * Outputs (varyings): vWorld/vNormal/vViewZ (headPlace), vCard (the card's -1..1
 *   frame), vKeep (the dissolve weight), vShade, vKind, vRnd (this floret's hash, so
 *   the petal count and rotation differ per floret, not per pixel), vRadial.
 * Invariants: hidden domes COLLAPSE to the cluster base (zero-area triangles) rather
 *   than being discarded in the vertex shader, so the draw stays one call; a floret's
 *   card is built from a tangent basis whose normal is its own MIXED toward the view
 *   by uFace (config floretFace = 0.45). Round 1 used the dome normal alone, most
 *   cards landed edge-on and the florets read as slivers; uFace = 0 is exactly that
 *   old behaviour. The hash keys (plantKey x aStrap) drive every jitter, so nothing
 *   moves between frames.
 * How to change safely: this file and nearHeadYarrowGeometry.ts are the same lines -
 *   the builder bakes the unjittered frame, this file jitters it. */
#include "forb/headAttribs.glsl"

varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ;
varying vec2 vCard;
varying float vKeep;
varying float vShade;
varying float vKind;
varying float vRnd;
varying vec3 vRadial; // rim, axis distance, height (aRK.xyz)

uniform vec2 uFade;
uniform float uActive;
uniform float uMinY;
uniform vec4 uDomes;
uniform vec4 uJit;
uniform float uFace;

#include "forb/headVert.glsl"
void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  float pk = plantKey();
  float h1 = hash12(vec2(pk, aStrap * 0.37 + 1.7));
  float h2 = hash12(vec2(pk, aStrap * 0.71 + 9.3));
  vRnd = h1;
  float kind = aRK.w; // 0 floret, 1 pedicel, 2 under-layer floret
  vShade = aMisc.w;
  vKind = kind;
  vCard = vec2(aCard.x, aCard.y * 2.0 - 1.0);
  vRadial = aRK.xyz;

  /* the plant keeps 3 to 6 of the baked domes; the rest collapse onto the base, so
   * one draw still holds every plant */
  float nDomes = mix(uDomes.x, uDomes.y, hash12(vec2(pk, 3.17)));
  float keepDome = step(aMisc.z, nDomes - 0.5);
  float yaw = (hash12(vec2(pk, 1.9)) - 0.5) * 2.0 * uJit.x;
  float ca = cos(yaw);
  float sa = sin(yaw);

  /* the view direction in the head's own frame: hf.tA/tB/faceN are world unit
   * vectors, so the head-local components are just their dot products. */
  vec3 toCam = normalize(cameraPosition - s.tip);
  vec3 toCamL = vec3(dot(toCam, hf.tA), dot(toCam, hf.tB), dot(toCam, hf.faceN));

  vec3 lp;
  vec3 ln;
  if (kind > 0.5 && kind < 1.5) {
    // a pedicel: the builder already laid it, only the cluster turn applies
    lp = turnZ(position, ca, sa);
    ln = turnZ(normalize(aNormal), ca, sa);
  } else {
    vec3 C = turnZ(aCentre, ca, sa) + vec3((h1 - 0.5), (h2 - 0.5), 0.0) * uJit.y;
    vec3 N = normalize(turnZ(aNormal, ca, sa) + vec3(h2 - 0.5, h1 - 0.5, 0.0) * 0.12);
    /* round 2c: pull the card's normal uFace of the way to the eye, so it turns and
     * shows its petals instead of a sliver, while its POSITION still comes off the dome.
     * The UNDER layer is excluded: turned to the eye it paints a flat olive patch. */
    N = normalize(mix(N, toCamL, uFace * (1.0 - step(1.5, kind))));
    float size = aMisc.x * (1.0 + (h2 - 0.5) * uJit.w);
    float rot = aMisc.y + (h1 - 0.5) * uJit.z;
    /* the card's tangent basis: N is up, t1 any vector across it (the apex normal is
     * +Z, where cross(+Z, +Z) dies, so fall back to +X) */
    vec3 t1 = cross(vec3(0.0, 0.0, 1.0), N);
    t1 = dot(t1, t1) > 1e-8 ? normalize(t1) : vec3(1.0, 0.0, 0.0);
    vec3 t2 = normalize(cross(N, t1));
    /* aCard is (u -1..1, t 0..1), so t must be centred AND halved: the old
     * vec2(aCard.x, aCard.y - 0.5) * size made the card 2*size wide and size tall and
     * squashed every floret 2:1 into a fish scale. 0.5 * size on both axes is the
     * square the builder bakes (bakeFloretCard: u*half, (t-0.5)*size). */
    vec2 q = vec2(aCard.x, aCard.y * 2.0 - 1.0) * 0.5 * size;
    float cr = cos(rot);
    float sr = sin(rot);
    q = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
    lp = C + t1 * q.x + t2 * q.y;
    ln = N;
  }
  lp *= keepDome;

  vec3 p = s.tip + (hf.tA * lp.x + hf.tB * lp.y + hf.faceN * lp.z) * r;
  vec3 n = normalize(hf.tA * ln.x + hf.tB * ln.y + hf.faceN * ln.z);
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  float d = distance(aXZ, cameraPosition.xz);
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, d));
  headPlace(p, n);
}
