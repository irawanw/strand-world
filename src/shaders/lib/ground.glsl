/* lib/ground.glsl - the ground material: turn the splat rules into ground pixels.
 *
 * Purpose: given a world point, the mesh normal and the view distance, ask
 *   lib/splat.glsl which layers the RULES pick, blend those layers' textures
 *   into one linear albedo, a world normal and (roughness, AO), and add the
 *   detail, grass-floor and moss terms. terrain.frag.glsl lights the result.
 * Include after lib/groundTables.glsl, lib/splat.glsl, lib/hextile.glsl,
 *   lib/macro.glsl, lib/moss.glsl and lib/meadow.glsl.
 * Pipeline (each stage one file in src/shaders/ground/):
 *   groundRules        layer pick + rule summary          groundRules.glsl
 *   groundFades        every distance blend weight        groundRules.glsl
 *   groundBlendLayers  textured + stored-mean blend       groundBlend.glsl
 *   groundResolve      mix them, far tint, detail normal  groundBlend.glsl
 *   groundMicro / groundBiome / groundMacroTerms          groundDetail.glsl
 *   groundUnderGrass   grass floor, turf, canopy AO       groundGrassFloor.glsl
 *   groundMoss         moss paint + relief                groundMoss.glsl
 *   groundFarStreaks, groundFarDesat                      groundDetail.glsl
 * Symptom -> stage: docs/CODEMAP.md. Every stage is a pure function of world
 *   position, view distance and uniforms; every distance change is a smoothstep.
 * Cost: worst pixel ~82 fetches (9-15 m on a steep face), 0 past avgToM; the
 *   gate is `npm run bench:3060` ground pass <= 3 ms (render/materials/groundCost.ts
 *   counts the budget from config).
 * Techniques: dynamic height blending (McCutcheon); hex-tiling (Mikkelsen,
 *   JCGT 2022); per-cell 90 deg rotation + mirror far; triplanar on faces.
 * How to change safely: change one stage, then `node tools/golden.mjs`. */

#include "ground/groundUniforms.glsl"
#include "ground/groundState.glsl"
#include "ground/groundLayers.glsl"
#include "ground/groundLayerForms.glsl"
#include "ground/groundRules.glsl"
#include "ground/groundBlend.glsl"
#include "ground/groundDetail.glsl"
#include "lib/bladeCover.glsl" // CP2.5c: the blades' fade, so the ground knows where they end
#include "ground/groundGrassFloor.glsl"
#include "ground/groundShell.glsl"   // ground shell: ?gShell=1 parallax tuft shell
#include "ground/groundMoss.glsl"

/** The whole ground pass. */
void groundShade(GroundIn gi, out GroundOut go, out GroundDebug dbg) {
  GroundRules gr;
  groundRules(gi, gr);
  groundRuleSummary(gr, go);
  dbg.forest = gr.forestRaw;
  dbg.landSlope = gr.landSlopeDeg;
  dbg.curv = gr.curv;
  dbg.fifth = gr.fifth;
  float gd = groundGrassCover(gr); // hoisted: groundFades gates by grass cover
  GroundFades f;
  groundFades(gi, gr.slopeDeg, gd, f);
  GroundBlend b;
  groundBlendLayers(gi, gr, f, b);
  groundResolve(gi, gr, f, b, go, dbg);
#ifndef KILL_MICRO
  if (stageAt(32.0, gi.viewZ)) groundMicro(gi, go);
#endif
#ifndef KILL_BIOME
  if (stageAt(64.0, gi.viewZ)) groundBiome(gi, go);
#endif
  // L2.1: the macro field feeds macroTerms, under-grass and moss; computed when
  // any of them runs (uStageMask 0 = all, so the shipped path always computes it)
  vec4 m = vec4(0.0);
  if (stageAt(128.0, gi.viewZ) || stageAt(256.0, gi.viewZ) || stageAt(512.0, gi.viewZ)) m = groundMacroView(gi.world.xz, gi.viewZ);
  dbg.m = m;
  dbg.xz = gi.world.xz;
  dbg.macroStep = 0.0;
  // debug view 44: does groundMacro jump for a 0.5 m step? (a second full
  // evaluation - never in a normal frame)
  if (gi.wantMacroStep) dbg.macroStep = abs(groundMacroCalc(gi.world.xz + vec2(0.5, 0.0)).y - m.y);
  dbg.grassCol = vec3(0.0);
  dbg.moss = 0.0;
  if (stageAt(128.0, gi.viewZ)) groundMacroTerms(gi, f, m, go);
  dbg.gd = gd * 0.5; // halved so the view cannot saturate
  dbg.dens = uGrassDensityByLayer[int(gr.layerIds[0] + 0.5)];
  float grassColLum = 0.0;
  float groundAo = 1.0;
  // L2.4a (stage x band matrix): moss + under-grass cost 1.4/1.2 ms past
  // 100 m at the vista cam and read sub-pixel there, so MOSS stops past
  // uMossUnderFade.y (its mask noise too) and fades with guFade across x..y.
  // The under-grass stage now keeps running past y: its COLOUR carries the
  // green (docs/G9_SEAMLESS_GRASS.md item 3), and there guFade is only its
  // detail fade. mossMaskAt's own 40-80 m mask fade is separate.
  float guFade = 1.0 - smoothstep(uMossUnderFade.x, uMossUnderFade.y, gi.viewZ);
  /* RL3.R (user aerial review 11-14): the share of this pixel the MEADOW THATCH row won
   * (layer 8 of the texture array - config/materialsReal.ts, and terrainDebug.glsl's brown
   * `?dbg=1` swatch). Its ROLE is grass_ground, so far past the blade range the ground must
   * read as grass again; the under-grass stage fades the scan by this weight x (1 - blade
   * cover). 0 for every other row, so scree and forest_litter keep their colours, and 0 in
   * the live program, which has no such row and compiles the term out. */
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
  const float MEADOW_THATCH_LAYER = 8.0;
  float thatchW = abs(gr.layerIds[0] - MEADOW_THATCH_LAYER) < 0.5 ? gr.weights[0] : 0.0;
#else
  float thatchW = 0.0;
#endif
  if (stageAt(256.0, gi.viewZ))
    groundUnderGrass(gi, gd, m, thatchW, go, dbg, grassColLum, groundAo, guFade);
#ifdef G_SHELL
  groundShell(gi, gd, go);
#endif
#ifndef KILL_MOSS
  if (stageAt(512.0, gi.viewZ) && guFade > 0.0)
    groundMoss(gi, gr, m, grassColLum, groundAo, go, dbg, guFade);
#endif
#ifndef KILL_STREAK
  if (stageAt(1024.0, gi.viewZ)) groundFarStreaks(gi, f, gd, go);
#endif
  groundFarDesat(f, go);
}
