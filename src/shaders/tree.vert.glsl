/* tree.vert.glsl (V1b) - one generated tree, standing on the DRAWN terrain,
 * bending in the one wind everything else reads.
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); `position` is the variant's
 * own model space with y = 0 at the root plate; out = world + clip.
 * Attributes - the same interleaved 13-float record as rocks and shrubs
 *   (world/scatter/scatter.ts, INSTANCE_STRIDE):
 *   aXZ       vec2  the planted root, world XZ
 *   aCuts     vec3  the R2 cut channels at aXZ minus the sink (the planted base)
 *   aRotTilt  vec4  yaw as cos/sin, then the lean axis-angle (x, z), y implicit 0
 *   aParams   vec3  scale, albedo gain, model index (species x variants + variant)
 *   aPart     float 0 = bark (trunk and branches), 1 = leaf card, 2 = the ground
 *                     mark (V1b2): a flat ellipse the shader builds under the tree
 *   aBark       vec3  THIS VARIANT's bark colour (linear): birch is pale, pine is
 *                     dark, and a shared material cannot carry a per-model uniform,
 *                     so it rides on the geometry like aHeight
 *   aHeight   float THIS VARIANT's height in metres at scale 1 (treeAssets.ts)
 * Uniforms: uCuts (lib/cuts.glsl), uCamXZ this frame's camera XZ, uFade (x = the
 *   distance the mesh starts dissolving, y = its width), uFadeIn (the impostor's
 *   arrival band, unused by the mesh but shared so one call sets both), uSway
 *   (x = tip lean metres per m/s for a tree of its OWN height, y = the sway rate
 *   1/s, z = leaf flutter as a fraction of the tree's height), uDryMix, plus the
 *   shared wind and the macro field's own three (lib/macro.glsl owns uHexA,
 *   uMacro, uDryRamp - declaring them again is a redefinition that kills the
 *   program, which is how V1a lost every shrub once).
 * Outputs (varyings): vWorld/vNormal world, vUv the leaf card's uv - and for the
 *   ground mark the ellipse space (-1..1, the fragment's falloff), vTint the albedo
 *   gain, vDry this tree's straw share, vViewZ for fog, vKeep 1 = solid.
 * Invariants:
 *   - the base is `cutsBlend(aCuts, aXZ, uCamXZ)`, the terrain's OWN expression at
 *     this world XZ, so a tree cannot float when the GPU drops a height cut the CPU
 *     bake did not know about (the PV-a rule).
 *   - the bend is `(h/H)^2 * H` with h = height above the root and H = this
 *     instance's own height: the root plate never moves, the tip moves by
 *     uSway.x per m/s whatever the tree's size (PLAN V1b "trunk bend ~ height^2").
 *     A 12 m pine and a 3 m birch in the same wind therefore tip by the same ANGLE,
 *     which is what makes a hillside sway as one.
 *   - the flutter is cross-wind and only on the leaf cards (aPart), so the trunk
 *     stays heavy and the crown shivers.
 *   - both fades multiply into ONE keep value: a pixel is drawn or discarded
 *     (lib/dither.glsl in the fragment), so the mesh/impostor crossfade needs no
 *     sorting and no per-instance transparency.
 * How to change safely: the instance transform is lib/vegPlace.glsl (the
 *   yaw-then-lean ORDER lives there now) and keep aHeight in step with the
 *   geometry treeAssets.ts bakes (it is measured from the same bounding
 *   box). */
#include "lib/vegVert.glsl"
#ifdef WIND_POSE
#include "lib/windPose.glsl"
uniform sampler2D uNodeAxis; // node -> axis id (RGBA32F, 256/row)
uniform int uPoseCopies;           // rows of the pose target (phase variants)
// No new attribute (T1): bark's aRank is all-zero and unused (aPart=0), so sotmOakSystem
// writes the node id there for the wind pose. Instanced leaves carry their axis in iLevel.
#endif

uniform vec3 uSway;
/* The mark a tree casts on the sward under it (V1b2). uKeyDir is the light the
 * mark stands in for; uShadow is (radius x height, offset x height, strength,
 * near-fade m) and uShadowLift the height above the planted base, all from
 * config/scatter.ts. */
uniform vec3 uKeyDir;
/* OAK1-L7 (LAB ONLY): the near 3D-leaf cross-fade, (amount, fade-from m, fade-to m, -).
 * Zeroes are off, and only the lab's own tree geometry carries the real-leaf vertices this
 * branch owns (aRank < 0), so the game compiles the same pixels it did. Declared for every
 * compile because the cross-fade is written outside the TREE3D block. */
uniform vec4 uLeaf3d;
/* OAK1-L10a: the leaf LOD bands - nearEnd m, midEnd m, cross-fade width m, - (lab only) */
uniform vec4 uLeaf3dBands;
uniform vec4 uShadow;
uniform float uShadowLift;
/* OAK3-N14 LIVE: relative scale about the planted base (1 = the built profile). The whole
 * model scales; leaf BLADES divide it out in leafInstance.glsl so they keep their real size. */
uniform float uTreeScale;
/* OAK3-LOD L1: when uLodMode > 0.5 the decider's per-level weights replace the distance bands,
 * so a level change is a stable-hash dithered cross-fade played over fadeS (HARD RULE). */
uniform float uLodMode;
uniform vec4 uLodWeights;
uniform vec4 uLodFade; // x = progress, y = stagger spread, z = from tier, w = to tier
uniform float uShellW; // OAK3-LOD L3g: the shell's own 2 s fade weight
uniform vec3 uShellCentre; // L4c: crown centre in leafLocal space - fade grows from inside the crown

attribute float aPart;
#ifdef LOD_VOLUME
/* L7a fix B: the removal level L_i gets its OWN attribute slot. iData.w (turn rank) is left
 * alone, so autumn still turns leaves in turn order. The 16 slots forced it before: position,
 * normal, uv, aPart, aRank | aXZ, aCuts, aRotTilt, aParams, aBirth | iPos, iQuat, iData,
 * iClump, iDensity, iBirth. iDensity and iBirth are both per-leaf-constant ranks in [0,1],
 * so they now share ONE vec2 (iRank) and the freed slot carries iLevel. */
attribute float iLevel;      // L7a removal level L_i (0 = removed first); OAK4-C packs axis*64 + level
// OAK4-C: the high bits carry the wind axis; decode the level so LOD is identical with wind off.
#define aLeafLevel mod(iLevel, 64.0)
uniform float uVolLambda; // L7a: continuous level from the tau=1px error rule (distance only)
uniform vec2 uVolBand;   // L7a: (floor lambda, growth scale at continuous lambda)
uniform float uVolKept;  // L7a: kept fraction, drives the fragment's (1-f) contrast mix
#endif
#ifndef LEAF_INSTANCED
attribute float aHeight;
#endif
/* How deep a leaf vertex sits inside its crown, 0 at the crown centre to 1 at the
 * shell (treeAssets.ts bakes it from the leaf-card bounding box); the fragment
 * spends it as ambient occlusion. 0 on bark and on the ground mark. */
#ifndef LEAF_INSTANCED
attribute float aDepth;
#endif
#ifndef LEAF_INSTANCED
attribute vec3 aBark;
#endif

varying float vLeaf;
varying vec4 vLeafPack; // x=vNear y=vLeaf3d z=vLeafF w=vShapeTier
varying vec4 vBark; // xyz = bark colour, w = aBirth (R6d signed LOD keep)
// SC2d: per-vertex bark macro detail for the space-colonized trunk (moss patch, brightness, hue
// lean, damp). Absent (0) on every other geometry, and the fragment only reads it when uHexA.y > 0.
#ifndef LEAF_INSTANCED
attribute vec4 aMacro;
#endif
varying vec4 vMacro;
varying float vDepth;
#ifdef LEAF_INSTANCED
varying float vTurn; // OAK3-N4: 1 when this leaf has turned colour this season
#endif
// OAK1-L7 (LAB ONLY): declared for EVERY compile, because the fragment reads them on the
// leaf path and tree.vert.glsl is also compiled without TREE3D (the hero/grove trees).
// `vLeafPack.x` is 1 on the lab's real 3D leaf geometry (aRank < 0, render/veg/oakLeaf.ts) and
// `vLeafPack.y` is 1 inside the near band, 0 past it; no game vertex has a negative rank and
// the game's uLeaf3d.x is 0, so both are dead terms there.

/* The per-leaf hue jitter seed (TB1). Declared HERE, above the TREE3D block, because
 * BOTH writers sit below it - `t3LeafNormal` inside that block and the plain-mesh
 * path after it - and GLSL needs the declaration before the first write. It used to
 * live INSIDE the TREE3D block, which quietly made `HERO` a TREE3D-only define; the
 * real-mode grove wears HERO without TREE3D too (TE1), and tree.frag declares this
 * varying under `HERO` alone. */
#ifdef HERO
varying float vLeafHue;
#endif

#ifdef TREE3D
/* P2a, the card-free 3D tree (docs/arch/P2_TREE3D_BRIEF.md, Cook et al. 2007).
 * The three buckets are drawRange PREFIXES of one rank order, so a nearer bucket
 * is a superset of a farther one: the tree thins, it never changes form.
 * - aRank: the leaf's rank in [0,1) (treeRank.ts), 0 on bark and on the mark;
 * - aLeafC: the leaf's centre in object space - the point a dying leaf shrinks to;
 * - uLeafCap: this bucket's leaf prefix (cap, the next bucket's cap, and the
 *   ramp between them over the final overlap before this bucket exits - the
 *   leaving bucket shrinks exactly the leaves the next one will not submit, so
 *   the handover cannot pop);
 * - uLeafCurve: f(d) anchors (fullM, midM, farM, draw edge m);
 * - uLeafTune: (f at midM, f at farM, area-keep gain cap, rank band m).
 * NO vegCoin on this path: every leaf leaves by shrinking, never a per-tree flip. */
attribute float aRank;
#ifndef LEAF_INSTANCED
attribute vec3 aLeafC;
#endif
/* OAK3-5f/ N2: one template per tier, one instance per leaf. The instance transform lives in
 * lib/leafInstance.glsl so the colour program and the sun's depth caster share ONE definition. */
#ifdef LEAF_INSTANCED
#define STRAND_TREE_SCALE_DECL // declared above for the bark program; don't redeclare here
#include "lib/leafInstance.glsl"
#endif
uniform vec3 uLeafBark;
uniform float uLeafHeight;
#ifdef LEAF_INSTANCED
#define LEAF_CENTER iPos
#else
#define LEAF_CENTER aLeafC
#endif
uniform vec4 uLeafCap;
uniform vec4 uLeafCurve;
uniform vec4 uLeafTune;
/** P2c: 1 on the mid/far buckets - leaves shade with the aggregate (impostor)
 * normal; 0 on near, which keeps the per-leaf dome normals. */
uniform float uLeafFace;
#ifdef LOD_VOLUME
#endif

float t3KeepF(float d) {
  if (d <= uLeafCurve.x) return 1.0;
  if (d >= uLeafCurve.w) return 0.0;
  if (d < uLeafCurve.y) return mix(1.0, uLeafTune.x, smoothstep(uLeafCurve.x, uLeafCurve.y, d));
  if (d < uLeafCurve.z) return mix(uLeafTune.x, uLeafTune.y, smoothstep(uLeafCurve.y, uLeafCurve.z, d));
  return uLeafTune.y * (1.0 - smoothstep(uLeafCurve.z, uLeafCurve.w, d));
}

float t3Cap(float d) {
  return uLeafCap.x + (uLeafCap.y - uLeafCap.x) * smoothstep(uLeafCap.z, uLeafCap.w, d);
}

/* P2c (brief step 1, the second cause): a thinned crown has lost the leaves
 * that used to stand between the sun and each kept leaf - per-leaf DOME normals
 * then hand every kept leaf a sun-facing `ndl`, and the crown arrives lighter
 * and yellower than the shipped billboard of the same tree (measured: the AO
 * pair alone did not close it - the KEY term owns the delta). So mid/far
 * (`uLeafFace` 1) leaves shade with the impostor's own aggregate normal: the
 * direction back to the eye with the same upward bias as impostor.vert.glsl,
 * the "right average" for a dome's visible side. near keeps the dome normals -
 * its crown is full and self-shadows on its own. Bark and mark keep theirs.
 * TB1: this runs for EVERY body vertex on the TREE3D path, so it is also where
 * the hero's per-leaf hue jitter seed is written (before the early return:
 * bark gets a seed too, and the fragment only spends it on leaves anyway). */
/* TE1: `varying float vLeafHue` used to be declared HERE, inside the TREE3D block,
 * and written by the non-TREE3D path below - so `HERO` alone never compiled. HERO is
 * no longer only the hero lab's define (the real-mode grove wears the same terms by
 * default), so the declaration now sits after this block, for every HERO compile. */

/* TB1 (planner review 02:36b): the Double billboard is a CROSS of two quads,
 * so one of them is edge-on to every view and rasterises as a 1 px dark line
 * where the crown silhouettes against the sky. Collapse a card about its leaf
 * centre as it turns edge-on (horizontal view dir only - the instance
 * transform runs after this, and leaf cards stand near-vertical anyway; a
 * flat card (n.xz ~ 0) never turns edge-on horizontally and keeps 1.0).
 * Non-HERO compiles to a constant 1.0 - the streamed trees are untouched. */
float heroEdgeF(vec3 local) {
/* (orbit every 30 deg: "leaf hidden even if front faced"): under LEAF_INSTANCED
 * `normal` is the shared blade's UN-rotated normal (each leaf's iQuat is applied in leafBasis),
 * so this test collapsed whole swaths of correctly facing leaves at some view angles. Real
 * instanced blades are single quads seen double-sided, not a billboard cross, and read thin
 * edge-on by themselves, so the collapse is off for them. Cross-card (non-instanced) HERO
 * builds keep it. */
#if defined(HERO) && !defined(LEAF_INSTANCED)
  vec2 toCam = uCamXZ - (aXZ + local.xz);
  vec2 n2 = normal.xz;
  if (dot(n2, n2) < 1e-6 || dot(toCam, toCam) < 1e-6) return 1.0;
  return smoothstep(0.10, 0.35, abs(dot(normalize(n2), normalize(toCam))));
#else
  return 1.0;
#endif
}

vec3 t3LeafNormal(vec3 n) {
#ifdef HERO
  vLeafHue = hash12(vec2(LEAF_CENTER.x + LEAF_CENTER.y * 1.7, LEAF_CENTER.z - LEAF_CENTER.y * 0.9)) * 2.0 - 1.0;
#endif
  // OAK1-L7: 1.25, not 1.5 - the lab's real leaves (aPart 1.4) keep their OWN normal, or
  // the dome normal flattens exactly the geometry that step exists to give thickness to.
  // The hue jitter above still runs for them. No game vertex is ever in (1.25, 1.5).
  // OAK1-L7: a real leaf (aRank < 0) keeps its OWN normal - the dome normal is the aggregate
  // normal of a card cluster, and painting it on real geometry flattens exactly the
  // thickness this step exists to add. The hue jitter above still runs for them.
  if (uLeafFace < 0.5 || aPart <= 0.5 || aPart >= 1.5 || aRank < -0.5) return n;
  vec3 toEye = vec3(cameraPosition.x - aXZ.x, 0.0, cameraPosition.z - aXZ.y);
  return normalize(vec3(toEye.x, 0.8 * max(1.0, length(toEye)), toEye.z));
}
#endif



void groundMark(float ownH, float base) {
    /* The mark: a flat ellipse at the top of the sward, pushed down-sun.
     * Deliberately NOT a sun-length projection - the scatter shaders have no
     * height field to walk (only a CDLOD node's own lattice), so a long quad would
     * float over the downhill side of every slope, which is a worse artefact than
     * a short shadow. The blob is trunk-weighted and small enough (0.36 h) that a
     * 20 deg slope moves the ground under it by less than its own soft edge.
     *
     * It sits `uShadowLift` above the base, not on the soil: the shadow of a
     * canopy falls on the grass, and at ground height the sward hides the mark
     * completely (veg_grove, 10-31 23:55).
     *
     * It fades out inside uShadow.w metres because its alpha is a dither: up
     * close the screen-door pattern would be the thing you see. */
    float r = uShadow.x * ownH;
    vec2 away = length(uKeyDir.xz) > 1e-3 ? -normalize(uKeyDir.xz) : vec2(0.0, 1.0);
    vec2 xz = aXZ + away * (uShadow.y * ownH + uv.x * r) + vec2(-away.y, away.x) * (uv.y * r);
    vWorld = vec3(xz.x, base + uShadowLift, xz.y);
    vNormal = vec3(0.0, 1.0, 0.0);
    vUv = uv;
    vLeaf = 2.0;
    vBark = vec4(0.0);
    vDepth = 1.0;
#ifdef HERO
    vLeafHue = 0.0;
#endif
    vTint = 1.0;
    vDry = 0.0;
    float md = distance(aXZ, uCamXZ);
    // Same far edge as the tree it belongs to, so a tree never keeps its shadow
    // after the tree itself has dissolved into the fog.
    float mfar = clamp((uFade.x + uFade.y - md) / max(uFade.y, 1e-3), 0.0, 1.0);
    vKeep = mfar * smoothstep(uShadow.w, uShadow.w + 6.0, md);
#ifdef TREE3D
    // The mark dies with its tree: it shrinks out on the same bark ramp.
    float bf = smoothstep(0.0, uLeafTune.w, min(t3KeepF(md), t3Cap(md)));
    vKeep *= bf;
    vLeafPack.z = t3KeepF(md);
#endif
    vec4 mvm = viewMatrix * vec4(vWorld, 1.0);
    vViewZ = -mvm.z;
    gl_Position = projectionMatrix * mvm;
}

/* OAK1-L7 (LAB ONLY): the near 3D oak leaves, kept out of treeBody so that function stays
 * the same shape it had. `aRank` is the stochastic leaf rank and is always in [0,1) for a
 * card, so the lab's stamped -1 is the discriminator (render/veg/oakLeaf.ts).
 * - heroNear3dPos: a real leaf is geometry, not a card - no stochastic shrink, no edge-on
 *   collapse; past the fade band it collapses onto its own centre so it costs no pixels at
 *   all, and the card it replaced has faded fully back in by then, so the crown never thins.
 * - heroNear3dFade: the pair the fragment cross-dissolves on, written on EVERY compile. The
 *   distance sits behind a uniform test, so the game (uLeaf3d.x = 0) never pays it. */
bool heroNear3d() {
#ifdef TREE3D
  return aRank < -0.5;
#else
  return false;
#endif
}

/* OAK1-L10a: the leaf LOD. Every card grew THREE copies of the same leaf - near (132 tris),
 * mid (24), far (8) - and the vertex shader keeps exactly one of them by camera distance, so the
 * lab has no sprite leaf anywhere. Which copy wins is hashed from the card centre and compared to
 * the band weight, so at a band edge some leaves are already on the next tier and some are not:
 * the crown cross-fades instead of popping, which a hard test cannot do. Gated on uLeaf3d.x, so
 * the game (0) never takes the test, and every vertex of one leaf shares one instance distance,
 * so a leaf clips whole and never leaves a sliver behind. */
float heroLeafHash() {
#ifdef TREE3D
  return fract(sin(dot(LEAF_CENTER.xz, vec2(127.1, 311.7))) * 43758.5453);
#else
  return 0.0;
#endif
}

/* OAK3-LOD L1 HARD RULE: each leaf has its own delayed slice of the 2 s fade (stable hash), so
 * only a few leaves change size in any frame. The leaving tier shrinks to 0 while the arriving
 * tier grows from 0 - a geometry morph, not a dither flip and never a screen door. */
float lodScale(vec3 centre) {
#ifdef LOD_SHELL
  return uShellW; // the shell owns its fade; never inherit the chunks' uLodFade
#endif
#ifdef TREE3D
  if (uLodMode < 0.5) return 1.0;
  float h = fract(sin(dot(centre.xz, vec2(127.1, 311.7))) * 43758.5453);
  float tier = -aRank - 1.0;
  // A settled level keeps its tier fully drawn. (L1 bug: from==to hit the leaving branch and
  // scaled every leaf to 0 - the exact bare-tree pop the rule forbids.)
  if (abs(uLodFade.z - uLodFade.w) < 0.5) return abs(tier - uLodFade.w) < 0.5 ? 1.0 : 0.0;
  // Short staggered swap; square roots preserve blade AREA (s²_leave + s²_arrive = 1),
  // so the crown never thins mid-fade. uLodFade.y is the short own-morph window (0.06).
  float wnd = uLodFade.y, margin = 0.06;
  float ts = margin + (1.0 - 2.0 * margin) * h;
  float u = clamp((uLodFade.x - ts) / wnd, 0.0, 1.0);
  u = u * u * (3.0 - 2.0 * u);
  return abs(tier - uLodFade.z) < 0.5 ? sqrt(1.0 - u) : (abs(tier - uLodFade.w) < 0.5 ? sqrt(u) : 0.0);
#else
  return 1.0;
#endif
}

bool heroLeafClip(float d) {
#ifdef LOD_VOLUME
  return false; // L7a: ONE leaf set is thinned by the stochastic rank, never a band switch
#endif
#ifdef LOD_SHELL
  return false; // a shell is never band-clipped as a macro leaf
#endif
#ifdef TREE3D
  if (uLeaf3d.x < 0.5 || aRank > -0.5) return false;
  float tier = -aRank - 1.0;
  // OAK3-LOD L1: the decider's slow fade overrides distance bands. Each leaf's stable hash
  // decides which of the two active tiers it belongs to; both draw through the whole fade.
  if (uLodMode > 0.5) return false; // no dither swap: the staggered scale morph below does the fade
  float near = uLeaf3dBands.x, mid = uLeaf3dBands.y, w = uLeaf3dBands.z;
  // OAK3-5c: tier 3 is the < 0.5 m MACRO leaf (smooth outline + vein relief).
  // Its end rides the unused .w of the existing vec4, so the game (uLeaf3d.x = 0,
  // .w = 0) compiles the same pixels it did before. The macro cross-fade is a
  // fixed 0.12 m - inside the brief's 0.1 m band, and narrow enough to cost
  // nothing outside the close view.
  float mac = uLeaf3dBands.w;
  float mw = 0.12;
  float on = tier > 2.5 ? (mac > 1e8 ? 1.0 : 1.0 - smoothstep(mac - mw, mac + mw, d))
    : tier < 0.5 ? (1.0 - smoothstep(near, near + w, d)) * (mac > 0.0 ? smoothstep(mac - mw, mac + mw, d) : 1.0)
    : tier < 1.5 ? smoothstep(near - w, near + w, d) * (1.0 - smoothstep(mid - w, mid + w, d))
    : smoothstep(mid - w, mid + w, d);
  return heroLeafHash() >= on;
#else
  return false;
#endif
}


void heroNear3dFade() {
  bool isLeaf = heroNear3d();
  vLeafPack.x = isLeaf ? 1.0 : 0.0;
  vLeafPack.y = 1.0;
  // OAK1-L10a: a leaf that was SUBMITTED is already the active LOD tier (the CPU picked it, and in
  // a fade band heroLeafClip above decides per leaf which of the two goes through), so it is
  // opaque. Fading it by distance here dissolved every leaf past `fadeEnd` - the crown drew bare
  // twigs with 336k leaf triangles in the frame. Only the cards still fade, and the lab draws none.
  if (uLeaf3d.x > 0.5 && !isLeaf) {
    vLeafPack.y = 1.0 - smoothstep(uLeaf3d.y, uLeaf3d.z, distance(aXZ, uCamXZ));
  }
}

#ifdef LEAF_INSTANCED
/* OAK3-5f item 3: rebuild stampLeaf's (u,axis,face) basis from the leaf's quaternion, so
 * one 96-sample template serves all leaves instead of copies of its vertices. Keeps
 * treeBody short and lets vegPlace read leafNrm on both the bark and leaf paths. */
void leafBasis(out vec3 leafPos, out vec3 leafNrm) {
  leafPos = leafLocal(position); // the shared chunk: exactly what the shadow caster uses
  vec3 nLeaf = normalize(leafQrot(iQuat, normal));
#ifdef LOD_SHELL
  nLeaf = normalize(normal); // shell envelope normal (identity iQuat would flatten it)
#endif
  // OAK3-5f2 H2 (foliage normal bending): blend each leaf's own normal toward the outward
  // direction of its clump, so a mass reads as a lit ball (bright top, dark underside) instead
  // of a hedge of independent light/dark flecks. The specular/alpha edge still uses nLeaf.
  vec3 nClump = normalize(iPos - iClump.xyz + vec3(1e-5));
  leafNrm = normalize(mix(nLeaf, nClump, iClump.w));
}
#endif

/** L7a: the shared wind displacement, kept out of treeBody so that function stays under the cap. */
vec3 treeSway(vec3 p, float h, float ownH) {
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  float phase = hash12(aXZ) * 6.2831853, ratio = h / ownH;
  float bend = uSway.x * ratio * ratio * ownH * length(w);
  vec2 dir = length(w) > 1e-4 ? w / length(w) : uWindDir;
  p.xz += dir * (bend * (0.75 + 0.25 * sin(uTime * uSway.y + phase)))
    + vec2(-dir.y, dir.x) * (uSway.z * ownH * ratio * ratio * sin(uTime * 4.7 + phase * 1.7) * aPart);
  return p;
}

#ifdef TREE3D
/** L7a: the retired ?lodv=tiers stochastic leaf position, kept for A/B outside treeBody. */
vec3 t3TierPos(vec3 leafPos, float f, float g) {
  if (heroNear3d()) return leafPos;
  if (aPart < 0.5) return position * smoothstep(0.0, uLeafTune.w, g);
  float gain = min(uLeafTune.z, 1.0 / sqrt(max(f, 0.05)));
  float s = clamp((g * (1.0 + uLeafTune.w) - aRank) / max(uLeafTune.w, 1e-4), 0.0, 1.0);
  return LEAF_CENTER + (leafPos - LEAF_CENTER) * clamp(s * gain, 0.0, uLeafTune.z) * heroEdgeF(leafPos);
}
#endif

void treeBody(float ownH, float base) {
#ifdef LEAF_INSTANCED
  if (iRank.x >= uDensity || iRank.y > uBirth) { gl_Position = vec4(2.0); return; } vec3 leafPos, leafNrm; leafBasis(leafPos, leafNrm);
#ifdef LOD_SHELL
  leafPos = uShellCentre + (leafPos - uShellCentre) * uShellW; // grow from the crown
#else
  leafPos = LEAF_CENTER + (leafPos - LEAF_CENTER) * lodScale(LEAF_CENTER);
#endif
#else
  vec3 leafPos = position; vec3 leafNrm = normal;
#endif
#ifdef TREE3D
  float d = distance(aXZ, uCamXZ);
  if (heroLeafClip(d)) { gl_Position = vec4(2.0); return; }
#ifdef LOD_VOLUME
  // Review 3: tree.frag mixes the leaf albedo toward uLeafMean by (1 - f) * 0.6, a weight tuned for
  // the retired pixel-rule fade. Fed the deep level's kept fraction it darkened the far crown by
  // ~18 % and failed the RGB gate, so f stays CONTINUOUS (fix A) but only 20 % of it buys contrast:
  // measured -4 % mean crown RGB from 60 m to 1000 m. Nothing outside LOD_VOLUME changes.
  float f = 1.0 - (1.0 - uVolKept) * 0.2, g = f;
#else
  float f = t3KeepF(d), g = min(f, t3Cap(d));
#endif
  vLeafPack.z = f; vec3 pos3 = leafPos;
#ifdef LOD_VOLUME
  // L7a (threejs-nanites): L_i < floor(lambda) gone; floor level shrinks over fract(lambda)
  // about its own centre; survivors grow by the MEASURED scale. Distance-only -> orbit invariant.
  if (aPart > 0.5) {
    float fl = uVolBand.x, fr = clamp(uVolLambda - fl, 0.0, 1.0);
    float keep = aLeafLevel < fl ? 0.0 : (aLeafLevel > fl ? 1.0 : 1.0 - fr);
    pos3 = LEAF_CENTER + (leafPos - LEAF_CENTER) * (keep * uVolBand.y) * heroEdgeF(pos3);
  }
#else
  pos3 = t3TierPos(leafPos, f, g);
#endif
  float h = max(pos3.y * aParams.x * uTreeScale, 0.0); // dying leaves stop paying wind
#else
  float h = max(position.y * aParams.x * uTreeScale, 0.0); // foot stays, crown bends
  vec3 pos3 = position;
#endif
#ifdef WIND_POSE
  // OAK4-C: hierarchical pose in TREE space, before placement. Wood reads its node->axis
  // map; a leaf's axis is packed in the high bits of iLevel (its parent twig's axis), so
  // leaf and twig get the SAME rigid transform and stay attached. Phase copy is a stable
  // hash of the tree position, so neighbours do not sway in lockstep.
  float wrow = floor(hash12(aXZ) * float(uPoseCopies));
#ifdef LEAF_INSTANCED
  float wax = floor(iLevel / 64.0);
#else
  int vnode = int(aRank + 0.5); // bark's aRank carries the node id under WIND_POSE
  float wax = texelFetch(uNodeAxis, ivec2(vnode % 256, vnode / 256), 0).r;
#endif
  vec4 wq; vec3 wt; windPosePair(wax, wrow, wq, wt);
  pos3 = mix(pos3, windPoseRot(wq, pos3) + wt, uTreeWind);
  leafNrm = windPoseRot(wq, leafNrm);
#endif
  vec3 p; vec3 n; vegPlace(pos3, leafNrm, aParams.x * uTreeScale, p, n);
#ifndef WIND_POSE
  p = treeSway(p, h, ownH); // the old rubber sway is REPLACED, never added to
#endif
  vWorld = vec3(aXZ.x, base, aXZ.y) + p;
#ifdef TREE3D
  n = t3LeafNormal(n);
#endif
  vNormal = normalize(n); vUv = uv; vLeaf = aPart;
#ifdef LOD_VOLUME
  vLeafPack.w = (aPart > 0.5 && aPart < 1.5) ? -aRank - 1.0 : -1.0; // aRank = rankFlag(-1) - tier
#endif

#ifdef LEAF_INSTANCED
  vTurn = step(iData.w, uPheno.z); // L7a fix B: turn rank again (iData.w is never overloaded)
#endif
  heroNear3dFade(); // OAK1-L7: the near-leaf cross-fade pair (0 = off, and off in the game)
#ifdef LEAF_INSTANCED
  vBark = vec4(uLeafBark, aBirth); vMacro = vec4(0.0);
#else
  vBark = vec4(aBark, aBirth); vMacro = aMacro;
#endif
#ifdef LOD_SHELL
  vDepth = mix(0.35, 1.0, clamp(dot(normalize(leafNrm), normalize(uKeyDir)) * 0.5 + 0.5, 0.0, 1.0)); // L3g
#elif defined(LEAF_INSTANCED)
  vDepth = iData.y;
#else
  vDepth = aDepth;
#endif

  vegTintDry(aParams.y);

  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
#ifdef TREE3D
  // No coin, no dissolve band: the far edge IS the shrink (f -> 0 at the draw
  // edge), and the only on/off left is the arrival reveal when a cell streams in.
  vKeep = vegArrive(aXZ);
#else
  vKeep = vegFade();
#endif
  gl_Position = projectionMatrix * mv;
}

void main() {
#ifdef LEAF_INSTANCED
  float ownH = max(uLeafHeight * aParams.x * uTreeScale, 1e-3);
#else
  float ownH = max(aHeight * aParams.x * uTreeScale, 1e-3);
#endif
  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  if (aPart > 1.5) {
#ifdef SHADOW_PASS
    // The ground mark is a dark disc painted on the soil under the crown - contact
    // shading, not geometry. In the sun's depth map it would throw a solid ellipse
    // beside the tree's own dappled shadow, so it draws nothing here (CP1.4).
    // z = 2 is outside the clip cube; the primitive is dropped before the fragment.
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
#endif
    groundMark(ownH, base);
    return;
  }
  treeBody(ownH, base);
}
