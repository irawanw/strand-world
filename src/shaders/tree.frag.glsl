/* tree.frag.glsl (V1b) - shade a tree, in BOTH its forms, from ONE file.
 * Purpose: a tree is either generated geometry (near) or a baked billboard (far),
 * and the two must not disagree about the sun, the wetness or the fog by even one
 * term - a crossfade between two shaders that differ is the pop the LOD exists to
 * hide. So this file is compiled twice (once per program) and the only thing
 * `IMPOSTOR` changes is where the albedo comes from.
 * Spaces: world for lighting and fog, view depth for fog; vUv is the leaf card's
 *   own uv (mesh) or the atlas cell's uv (IMPOSTOR).
 * Uniforms:
 *   uLeaf   sampler2D  the ez-tree leaf alpha texture (sRGB: three uploads it as
 *                      SRGB8_ALPHA8, so the fetch is ALREADY linear here) - mesh
 *   uBark   per-vertex THIS variant's bark colour, on the geometry (treeAssets.ts)
 *   uAtlas  sampler2D  the baked albedo+coverage atlas, LINEAR half-float - IMPOSTOR
 *   uDryMix float      cap on the field-driven straw share (applied in the vert)
 * plus the shared key/sky/fog/cloud/rain bundle declared by the lib chunks.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks, exactly like the shrubs, the rocks and the terrain.
 * Invariants:
 *   - the atlas holds ALBEDO and COVERAGE, never lit colour (the shrub rule): baking
 *     the sun into the billboard would freeze this frame's lighting on every distant
 *     tree, and a sunset would light the mesh and not the billboard.
 *   - leaf cards and the billboard are alpha-CUTOUT, never blended: instanced draws
 *     stay unsorted and depth-correct, and the dissolve (which IS a discard)
 *     composes with them. The threshold is mip-aware (lib/cutout.glsl): the leaf
 *     sprite covers ~15% of its texture, so a hard 0.5 cut deletes a minified card
 *     whole and leaves the trunk standing (the bare-pole bug, 10-31).
 *   - HQ2: with OPAQUE_LEAF defined (the settled Q1 hero-crown twin only), all five
 *     discard sites - tier split, atlas cutout, 3d cross-dissolve, card cutout and
 *     LOD dissolve (in lib/dither.glsl) - compile out, leaving ZERO discard in the
 *     generated WGSL so early-Z works. Never use it on a fading tree.
 *   - `gl_FrontFacing` flips the normal: a leaf card is double-sided, and the back
 *     of a card lit from the front shades as if the sun came through the crown.
 *   - the ambient is dimmed to 0.85: the inside of a crown is shaded by the crown.
 *     A tree has no scanned AO, so this is the only self-shadow it gets in V1b.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks `vegKeyLight`/`vegAtmosphere` (lib/vegLight.glsl, lib/atmosFog.glsl)
 *   - materials disagreeing about the sun is the "vegetation from another
 *   game" artifact, so a lighting change lands in the chunk, not here. */
#include "lib/vegFrag.glsl"
uniform float uLodDissolve; // >0.5 = use vBirthKeep instead of vKeep

/* OAK1-L7 (LAB ONLY): the near 3D leaves - (amount, fade-from m, fade-to m, -) and their
 * albedo. Zeroes are off, and the aPart 1.4 vertices exist only in the lab's own copy of
 * the tree, so `?hero=1`, the grove and the golden plates draw what they always did. */
uniform vec4 uLeaf3d;
uniform vec3 uLeaf3dColor;
/* OAK1-L7b (LAB ONLY): the near leaf's baked albedo detail (midrib, veins, pale margin),
 * baked once in render/veg/oakLeafTexture.ts. Fetched only inside the uLeaf3d.x branch. */
uniform sampler2D uLeaf3dTex;
varying vec4 vLeafPack; // x=vNear y=vLeaf3d z=vLeafF w=vShapeTier
#ifdef IMPOSTOR
uniform sampler2D uAtlas;
#else
uniform sampler2D uLeaf;
// Written by tree.vert.glsl, which only the TREE3D compile uses - so the varying is
// declared for that compile alone, or the impostor program would fail to link.
#endif
uniform float uDryMix;
uniform vec3 uStraw;
/** The ground mark (V1b2): (radius x height, offset x height, strength, near-fade
 * m). The vertex shader builds the ellipse; this is its darkness. */
uniform vec4 uShadow;
/** The surface the mark lies on: moss under a tree, bleached sand under a palm
 * (config/scatter.ts `treeMarkAlbedo` / `palmMarkAlbedo`). */
uniform vec3 uMark;
#ifndef IMPOSTOR
varying float vLeaf;
varying vec4 vBark; // xyz bark, w = aBirth (R6d signed LOD keep)
varying vec4 vMacro; // SC2d: see tree.vert
varying float vDepth;
#endif
#ifdef TREE3D
/* P2a contrast correction (Cook et al. 2007): as the kept leaf fraction f falls,
 * every leaf's colour runs toward the crown's mean - "less contrast, less
 * resolution" - and at the draw edge the crown is the mean colour, which the
 * shared haze then finishes into the fog.
 * P2c self-shadow (brief step 1): a thinned crown has fewer leaves in front of
 * each other, so the kept leaves must pay back the occlusion the full crown had.
 * `uLeafAo` is the bucket's (interior, shell) AO pair: near = the shipped mesh
 * pair (0.6, 1.0); mid/far = the crown read as AGGREGATE foliage, every leaf at
 * the interior shading - the same self-shadow the baked billboard carries as its
 * flat 0.6 (the IMPOSTOR path), which is what keeps a 100-300 m crown from
 * arriving lighter than the shipped one. */
uniform vec3 uLeafMean;
/* OAK3-N4 SEASONS: tints multiplied onto the baked leaf albedo. (1,1,1) at both ends is a
 * no-op, so every shipped/game pixel is unchanged; the lab drives these from the phenology. */
uniform vec4 uPheno; // OAK3 polish: (leafFrac, sizeFrac, turnFrac, -); shared with the vertex pass
uniform vec3 uPhenoGreen;
uniform vec3 uPhenoTurn;
#ifdef LEAF_INSTANCED
varying float vTurn;
#endif
uniform vec2 uLeafAo;
#ifdef LOD_VOLUME
/* USER 11-17 leaf shapes ("lod 0 real leaf, lod 1 rounded leaf, lod 2/3 fine"): every leaf is
 * submitted as the tier-2 blade (the volume mesh) and, near the camera, ALSO as the lobed tier-0
 * and/or rounded tier-1 leaf (sotmLeaves pickShapeChunks). Each pixel keeps exactly ONE of them:
 * the pixel-rule weights c0 (lobed) / c1 (lobed+rounded) cut one ordered-dither threshold into
 * three complementary ranges, so across a band a leaf trades shapes gradually with distance and
 * at rest outside the bands only one shape draws. uShapeForce >= 0 pins the shape (lab LOD test). */
uniform vec4 uShapeBands; // (lobed start, lobed end, rounded start, rounded end) metres
uniform float uShapeForce;
void leafShapeClip() {
  if (vLeafPack.w < -0.5 || vLeafPack.w > 2.5) return; // not a leaf / the macro close-up leaf
  float c0, c1;
  float d = distance(cameraPosition, vWorld);
  if (uShapeForce > -0.5) { c0 = uShapeForce < 0.5 ? 1.0 : 0.0; c1 = uShapeForce < 1.5 ? 1.0 : 0.0; }
  else if (uShapeBands.x > 0.0 && uShapeBands.x < 1e8 && d <= uShapeBands.y) {
    // The CPU picks one tier inside the lobed band (pickShapeChunks' singleTier) and
    // pins uShapeForce there. Derive the same rule here: a pinned tier must never
    // pay the split dither, whichever backend last applied the camera.
    c0 = vLeafPack.w < 0.5 ? 1.0 : 0.0;
    c1 = vLeafPack.w < 1.5 ? 1.0 : 0.0;
  } else {
    float s0 = smoothstep(uShapeBands.x, uShapeBands.y, d), s1 = smoothstep(uShapeBands.z, uShapeBands.w, d);
    c0 = 1.0 - s0; c1 = c0 + s0 * (1.0 - s1);
  }
  float lo = vLeafPack.w < 0.5 ? 0.0 : (vLeafPack.w < 1.5 ? c0 : c1);
  float hi = vLeafPack.w < 0.5 ? c0 : (vLeafPack.w < 1.5 ? c1 : 1.0);
  float h = bayer4(gl_FragCoord.xy); // (k + 0.5) / 16, never 0 or 1
#ifndef OPAQUE_LEAF
  if (h <= lo || h > hi) discard;
#endif
}
#endif
#endif
#ifdef HERO
/* TB1 (planner TB1 brief 00:30): the hero terms - PBR bark, per-leaf hue
 * jitter, back-light. Compiled only with { TREE3D, HERO } (heroSystem.ts), so
 * no streamed tree and no live pixel ever sees them. */
#include "lib/heroShade.glsl"
varying float vLeafHue;
#endif

vec3 treeAlbedo() {
  vec3 albedo;
#ifdef IMPOSTOR
  vec4 baked = texture2D(uAtlas, vUv);
  // The cut and the colour are the shared rule of lib/cutout.glsl. The atlas is
  // baked with no blending, so its mip chain averages the tree's albedo with the
  // cleared (black, alpha 0) background and the two fall off together; `cutoutColour`
  // un-multiplies that, which is what stops a distant crown being a black mark, and
  // the floor in `cutoutThreshold` is what stops it being a dot grid.
#ifndef OPAQUE_LEAF
  if (baked.a < cutoutThreshold(uAtlas, vUv, 0.5)) discard;
#endif
  albedo = cutoutColour(baked.rgb, baked.a);
#else
  if (vLeaf > 1.5) {
    // The ground mark has no surface to shade; `lit` is replaced below. It must
    // not fall into the leaf branch: its uv is ellipse space, and cutting on the
    // leaf alpha there would punch holes in the shadow.
    albedo = vec3(1.0);
  } else {
    vec4 leaf = texture2D(uLeaf, vUv);
    // OAK1-L7 (lab only): the real leaves (vLeaf 1.4) and the cards they replace cross-
    // dissolve across uLeaf3d.y..z with the repo's dithered discard, so nothing pops -
    // one side thins exactly as the other grows. A real leaf has no sprite: it skips the
    // cutout and takes the row's albedo, while everything downstream (hue jitter, leaf
    // AO, translucency) stays the same leaf path the card rode.
    float near3d = vLeafPack.x;
    // LEAF vertices only: bark and the ground mark sit at vLeaf 0 and 2 and must never
    // dissolve (the first cut gated nothing, and the trunk vanished inside the band).
    // Only a card that GREW real leaves trades places with them (aBark.x is the mark the
    // generator stamps on it): any other card keeps drawing, so the crown never thins inside
    // the band. Past the band the real leaf collapses to a point and its card is back.
    if (uLeaf3d.x > 0.5 && vLeaf > 0.5 && vLeaf < 1.5) {
      float keep3d = near3d > 0.5 ? vLeafPack.y : (vBark.x > 0.5 ? 1.0 - vLeafPack.y : 1.0);
      dissolve(keep3d);
    }
    // Only the LEAF cards are alpha-cutout: a twig's uv indexes the leaf texture at
    // mostly-transparent pixels, and cutting on it discarded the whole trunk (the
    // V1a "nothing renders" bug, same trap for the same reason).
    if (vLeaf > 0.5 && near3d < 0.5) {
      // Mip-aware: the sprite's mip mean is ~0.15, so a fixed 0.5 would drop the
      // whole card once it samples above mip 1.
#ifndef OPAQUE_LEAF
      if (leaf.a < cutoutThreshold(uLeaf, vUv, 0.5)) discard;
#endif
    }
    albedo = mix(vBark.rgb, cutoutColour(leaf.rgb, leaf.a), min(vLeaf, 1.0));
    // OAK1-L7b: the leaf's own detail, fetched in the leaf's OWN uv (across / along the
    // blade), multiplied by the row's colour. No noise here - the veins are a picture.
    if (near3d > 0.5) albedo = uLeaf3dColor * texture2D(uLeaf3dTex, vUv).rgb;
#ifdef TREE3D
    // Leaves only (vLeaf == 1): the bark keeps its own grain. P2c: `uLeafMean` is
    // averaged over the texels THIS fetch keeps, in the SAME transform as the
    // `cutoutColour` it replaces (treeFar.meanLeafColour) - a raw-texel mean sat
    // in a darker, less saturated space than the albedo being replaced.
    // L7a contrast correction: strength <= 0.6 (Cook) so far leaves keep some variation.
    albedo = mix(albedo, uLeafMean, (1.0 - vLeafPack.z) * 0.6 * step(0.5, vLeaf) * (1.0 - step(1.5, vLeaf)));
#endif
#ifdef HERO
    // TB1: real bark on the wood; the leaf keeps the sprite's OWN colour (the
    // cutoutColour above) with a per-leaf hue jitter so no two leaves match.
    // OAK1-L5: moss crusts the top faces and the base (heroMoss returns `albedo`
    // untouched for every shipped material, whose uMoss is zeroes).
    // SC2d (planner item c): heroBarkMacro adds the per-tree macro drift and the moss the scan lost;
    // it is gated on uHexA.y, so the shipped hero tree and the grove are untouched.
    if (vLeaf < 0.5) albedo = heroBarkMacro(heroMoss(heroBarkAlbedo(vUv), vNormal, vWorld, vUv), heroBarkAO(vUv), vMacro, vNormal);
    else albedo = heroLeafGain(heroHueRot(albedo, vLeafHue * uHero.y));
#ifdef LEAF_INSTANCED
    albedo *= mix(uPhenoGreen, uPhenoTurn, vTurn); // N4 path: keeps summer byte-identical
    if (uPheno.z > 0.0) { // a turn key is active: dry leaves take an ABSOLUTE tan, no green boost
      vec3 dry = uPhenoTurn * (0.85 + 0.3 * texture2D(uLeaf3dTex, vUv).r);
      albedo = mix(albedo, dry, vTurn);
    }
#endif
#endif
  }
#endif
  return albedo;
}

/* A shadow IS the missing key light. The ground under a canopy keeps only the
 * hemisphere, so the mark is the surface's own albedo lit by the sky and the
 * bounce alone - the same expression the terrain uses with the sun switched
 * off. `uMark` carries WHICH surface: moss for a tree in grass, sand for a palm
 * on a beach (the moss value punched a green hole in the sand, `shore_fly`).
 * `treeShadowStrength` then adds back the sun's share: at 0 the patch arrives
 * at the colour the open ground has (no mark), at 1 it is the full shadow. Both
 * halves follow the hour on their own, and the cloud sheet is already inside
 * `key`, so a shadow thins with the light that casts it.
 *
 * The sun's share comes back as a FLOOR on the key, not as `key * keyDir.y`:
 * at a 4 deg sun that product is ~0, and the mark was then a black ellipse on
 * bright sand (`shore_fly`, 11-01) because the dusk hemisphere alone is an
 * order of magnitude dimmer than sunlit ground. A shaded patch really does
 * keep what the low sky and the sand itself scatter back, so the floor is a
 * constant of the key's own colour - warm at dusk, washed out at noon - and it
 * still dies with the light that casts it. */
#ifndef IMPOSTOR
vec3 markLit(vec3 key) {
  return uMark *
    (mix(uGroundColor, uSkyColor, 0.5) +
      key * (0.3 + 0.45 * uKeyDir.y) * (1.0 - uShadow.z));
}
#endif

vec3 shadeTree(vec3 albedo) {
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  albedo = wetAlbedo(albedo, n.y);

  vec3 key = vegKeyLight(vWorld.xz);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  /* AO, the rock rule ()): the key keeps 65 % of itself under AO
   * (the 0.35 mix scatter.frag hard-codes so the two files cannot drift apart) and
   * nothing goes below the 0.6 floor. Before this a trunk's unlit side had only the
   * hemisphere times a 0.05-linear bark, which after ACES is a black silhouette -
   * the agreed "trunks in shadow are flat BLACK".
   * Leaves pay for the crown's interior: `vDepth` is 0 at the crown centre and 1 at
   * the shell, so the inside of a crown sits at 0.6 and its sunlit shell at 1.0.
   * That, plus the dome normals treeAssets.ts bakes, is what gives a crown volume
   * instead of one even green mass of flat cards. */
  float ao = 0.6;
#ifndef IMPOSTOR
#ifdef TREE3D
  // P2c: the bucket's (interior, shell) pair. near = the shipped pair; mid/far
  // sit BOTH at the interior 0.6 - a 35 %/12 % crown has lost the self-shadow
  // the full one had, and the aggregate-foliage darkening is what pays it back
  // (and matches the flat 0.6 the baked billboard of the same tree carries).
  if (vLeaf > 0.5) ao = mix(uLeafAo.x, uLeafAo.y, clamp(vDepth, 0.0, 1.0));
#ifdef LOD_SHELL
  ao = mix(uLeafAo.x, 1.0, clamp(vDepth, 0.0, 1.0)); // L3g: lit shell, not the darkest interior
#endif
#else
  if (vLeaf > 0.5) ao = mix(0.6, 1.0, clamp(vDepth, 0.0, 1.0));
#endif
#endif
#ifdef HERO
  // TB1: the wood takes the bark map's crevice AO and its tangent detail (the
  // ground mark keeps its own shading below - heroBark is 0 there).
  float heroBark = (1.0 - step(0.5, vLeaf)) * (1.0 - step(1.5, vLeaf));
  if (heroBark > 0.5) {
    ao = heroBarkAO(vUv);
    n = heroBarkNormal(n, vUv, dFdx(vWorld), dFdy(vWorld));
  } else if (vLeaf > 0.5 && vLeaf < 1.5) {
    // OAK1-L3 (lab only): uLabCrown is zeroes for the hero plant and every grove tree,
    // so this line returns `ao` untouched outside treelab.html.
#ifndef LEAF_INSTANCED // OAK3-5f2 H3: vDepth is shadow LIGHT here, not a radial crown radius
    ao = heroCrownAo(ao, clamp(vDepth, 0.0, 1.0), n);
#endif
  }
#endif
  vec3 keyAO = key * mix(1.0, ao, 0.35);
#ifdef IMPOSTOR
  float leafW = 1.0; // the impostor variant is all crown (no vLeaf)
#else
  float leafW = (vLeaf > 0.5 && vLeaf < 1.5) ? 1.0 : 0.0;
#endif
  vec3 lit = hemiLambertAO(n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao) +
             sunSpec(n, viewDir, uKeyDir, keyAO, 0.75, uWet) * mix(1.0, VEG_LEAF_SPEC, leafW);
  lit += leafW * albedo * keyAO * VEG_LEAF_WRAP * (1.0 - max(dot(n, uKeyDir), 0.0));
  /* Translucency (): a back-lit crown glows instead of cutting a
   * black hole in the sky. The cheap leaf term - light arriving on the far side of
   * the card, `dot(-n, keyDir)` - weighted by the albedo, so dense dark bark barely
   * transmits and no extra uniform is needed. */
  // Dry leaves do not transmit green, but only when a turn key is actually active - summer's
  // step(0,0) leaves must keep the shipped translucency.
  float dryTrans = 1.0;
#ifdef LEAF_INSTANCED
  if (uPheno.z > 0.0) dryTrans = 1.0 - vTurn;
#endif
  lit += albedo * key * VEG_LEAF_TRANSMIT * max(dot(-n, uKeyDir), 0.0) * dryTrans;
#ifndef IMPOSTOR
  if (vLeaf > 1.5) lit = markLit(key);
#endif
#ifdef HERO
  // TB1: the bark's roughness-driven sheen, and the back-light lobe on leaves
  // only (the mark is not a leaf - it must stay a shadow).
  if (heroBark > 0.5) lit += heroBarkSpec(key, n, viewDir, vUv);
  else if (vLeaf > 0.5 && vLeaf < 1.5) {
    // OAK1-L7b (LAB ONLY): the real leaves transmit MORE, scaled by how THIN the leaf is -
    // the same crown-depth term heroCrownSun shades with, since that IS the thickness of
    // foliage behind a leaf. The game's vLeafPack.x is 0, so `thin` is exactly 1 and its pixels do
    // not move; the lab's gain rides uLeaf3d.w.
    float thin = mix(1.0, uLeaf3d.w * (0.4 + clamp(vDepth, 0.0, 1.0)), vLeafPack.x * uLeaf3d.x);
    lit += heroBack(key, albedo, viewDir, thin);
#ifndef LEAF_INSTANCED // OAK3-5f2 H3: no shell-radius rim on clump-shaded leaves
    lit = heroCrownSun(lit, clamp(vDepth, 0.0, 1.0), n);
#endif
  }
#endif

  return lit;
}

#ifdef BAKE_PASS
/* Impostor bake (bakeFromStand.ts): the impostor atlas is baked by drawing the stand tree with
 * THIS material - the reference method (agargaro/octahedral-
 * impostor createTextureAtlas: the target is drawn with its own material inputs). The bake
 * camera is ortho along uBakeF; outputs are the mesh's own pre-light inputs:
 *   BAKE_PASS 1  the albedo shadeTree lights (treeAlbedo x vTint, straw mix) of the bake tree
 *   BAKE_PASS 2  the shading normal (facing the frame) as a plain vector n * 0.5 + 0.5: MSAA and mips
 *                then AVERAGE it linearly, and the shortened length is the leaf spread the relight needs
 *   BAKE_PASS 3  r = vDepth (crown depth shadeTree reads), g = leaf flag, b = frame depth 1.05 - t/R
 *   BAKE_PASS 4  DIAGNOSTIC (?bakeLit=1): the mesh's own lit colour x 0.5 at the page's sun
 * MSAA resolve against a zero clear premultiplies every output by coverage. */
uniform vec3 uBakeF;
uniform vec3 uBakeEye;
uniform float uBakeInvR;
vec4 bakeOut(vec3 albedo) {
  if (vLeaf > 1.5) discard; // the ground mark is not part of the tree
#if BAKE_PASS == 1
  return vec4(clamp(albedo, 0.0, 1.0), 1.0);
#elif BAKE_PASS == 2
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
#ifdef HERO
  if (vLeaf < 0.5) n = heroBarkNormal(n, vUv, dFdx(vWorld), dFdy(vWorld));
#endif
  if (dot(n, uBakeF) < 0.0) n = -n;
  return vec4(n * 0.5 + 0.5, 1.0);
#else
  float leaf = step(0.5, vLeaf) * (1.0 - step(1.5, vLeaf));
  float hs = 1.05 - dot(uBakeEye - vWorld, uBakeF) * uBakeInvR;
  return vec4(clamp(vDepth, 0.0, 1.0), leaf, clamp(hs, 0.0, 1.0), 1.0);
#endif
}
#endif

void main() {
  // The dissolve first: a pixel that is not drawn must not pay for the fetches.
  float keep = vKeep;
#ifndef IMPOSTOR
  if (uLodDissolve > 0.5) keep = vBark.w; // R6d: fade buckets carry signed keep in aBark slot
#endif
#ifndef IMPOSTOR
  // The mark's alpha is a dither, so its falloff belongs INSIDE the dissolve: the
  // edge gets dithered too and there is no hard rim ("a tree
  // standing in sun with no shadow reads fake").
  if (vLeaf > 1.5) {
    // R6h: preserve the sign of a hand-off keep (negative = outgoing half).
    float fall = 1.0 - smoothstep(0.3, 1.0, length(vUv));
    keep = (keep < 0.0 ? -1.0 : 1.0) * abs(keep) * fall;
  }
#endif
#ifdef LOD_SHELL
  keep = 1.0; // the shell has no per-tree arrival ramp; never dissolve it
#else
  dissolve(keep);
#endif
#ifdef LOD_VOLUME
  leafShapeClip(); // USER 11-17: one leaf shape per pixel (lobed / rounded / blade)
#endif

  vec3 albedo = treeAlbedo();
  albedo *= vTint;
  // vDry already carries the uDryMix cap (the vert clamps it), so no second mix.
  albedo = mix(albedo, uStraw, vDry);

  vec3 lit = shadeTree(albedo);
  // Aerial perspective: the one shared expression (lib/atmosFog.glsl), so a
  // tree at 1 km arrives at the same colour as the hillside behind it.
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
#ifdef BAKE_PASS
  // The full program runs unchanged and only the written colour is swapped: an early return
  // let the driver strip the crown program differently and its link failed (empty log).
  gl_FragColor = BAKE_PASS == 4 ? vec4(clamp(lit * 0.5, 0.0, 1.0), 1.0) * step(vLeaf, 1.5) : bakeOut(albedo); // the albedo shadeTree lights: tinted + straw
#else
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#endif
}
