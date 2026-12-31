/* ground/groundRules.glsl - stage 1 of groundShade: which layers the splat
 * rules pick here, and the distance-driven blend weights.
 *
 * The LAYER CHOICE is lib/splat.glsl's alone (the CPU twin world/materials/
 * splat.ts asks the same question), so a CPU bake and this shader cannot
 * disagree. The rules threshold on the LANDFORM slope (LOW cut, 160 m band
 * limited): a rule reacting to a 3 m dip paints a camouflage spot that size.
 * Rule inputs are warped (long bend) and frayed (6 m / 25 m), so a border is a
 * ragged front, not a contour of the field. */

void groundRules(GroundIn gi, out GroundRules gr) {
#ifdef KILL_RULES
  // cost-probe arm (`?tk=RULES`): the whole rule stage - the field and
  // curvature fetches, the warp/fray noise and the top-K pick - is replaced by
  // one constant pick. Every later stage (fades, blend, detail, moss, lighting)
  // still runs on it, so this arm prices groundRules itself.
  gr.slopeDeg = 20.0;
  gr.landSlopeDeg = 20.0;
  gr.moisture = 0.5;
  gr.forestRaw = 0.3;
  gr.forest = 0.3;
  gr.curv = 0.0;
  gr.ruleSlope = 20.0;
  gr.ruleCurv = 0.0;
  gr.ruleMoist = 0.5;
  gr.fifth = 0.0;
  gr.n = SPLAT_TOP;
  for (int i = 0; i < SPLAT_TOP; i++) {
    gr.layerIds[i] = float(i);
    gr.weights[i] = 0.4 - 0.1 * float(i);
  }
  return;
#endif
  gr.slopeDeg = degrees(acos(clamp(gi.meshNormal.y, -1.0, 1.0)));
  gr.landSlopeDeg = degrees(acos(clamp(gi.landformN.y, -1.0, 1.0)));
  vec2 fieldUv = gi.world.xz * uFieldInv + 0.5;
  // A/B 64: mip 0 (the field's far mips are 256-512 m texels and draw facets)
  vec2 fld = ABB(64) ? textureLod(uField, fieldUv, 0.0).rg : texture2D(uField, fieldUv).rg;
  gr.forestRaw = fld.g;
  gr.moisture = fld.r;
  gr.forest = fld.g * forestSlopeCut(gr.landSlopeDeg);
  gr.curv = groundCurvature(gi.tex);
  vec2 xz = gi.world.xz;
  gr.ruleSlope = gr.landSlopeDeg + uWarpA.x * splatWarpS(xz) + uRagged.x * ragged(xz, 0.0);
  float ruleHeight = gi.world.y + uWarpA.y * smoothstep(6.0, 60.0, gi.world.y) * splatWarpH(xz) + uRagged.y * ragged(xz, 137.0);
  gr.ruleCurv = clamp(gr.curv + uRagged.z * ragged(xz, 411.0), -1.0, 1.0);
  gr.ruleMoist = clamp(gr.moisture + uRagged.w * ragged(xz, 733.0), 0.0, 1.0);
  // The worn path, if any is loaded (lib/trail.glsl): two 0..1 numbers, both 0
  // in the shipped world.
  vec2 trailInfl = gTrailSet ? trailInfluenceOf(gTrail) : trailInfluenceAt(xz, ragged(xz, 77.0)); // L1: the frame main() computed once
  splatTop(gr.ruleSlope, ruleHeight, gr.ruleCurv, gr.ruleMoist, gr.forest, trailInfl,
           gr.layerIds, gr.weights, gr.n, gr.fifth);
}

/** The rule answers the caller and the debug views read: the sand share (the
 * beach gate reads the same rule table instead of a second altitude number),
 * the runner-up's share and id, and the three thresholded inputs. */
void groundRuleSummary(GroundRules gr, inout GroundOut go) {
  go.slopeDeg = gr.slopeDeg;
  go.sandWeight = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++)
    if (i < gr.n && gr.layerIds[i] == uSandLayer) go.sandWeight += gr.weights[i];
  go.secondWeight = gr.n > 1 ? gr.weights[1] : 0.0;
  // ids are floats: convert explicitly (ANGLE rejects float vs int -1)
  go.secondLayer = gr.n > 1 ? int(gr.layerIds[1] + 0.5) : -1;
  go.ruleFields = vec3(gr.ruleSlope, gr.ruleCurv, gr.ruleMoist);
  go.layerOut = int(gr.layerIds[0] + 0.5);
}

/* ground texture near-only (config/perfLook.ts, `?gDetailM=D`): on the pixels
 * the grass-cover rules call covered (gd > uTexNear.y) the texture fades to the
 * stored mean of THIS spot across (D, 2D) - a band as wide as D, never a step -
 * and the far colour IS the mean the near texture averages to, so brightness and
 * hue do not shift across the band while the macro tone swing still runs (it
 * multiplies after the mix). Rock and bare ground keep their texture at every
 * distance. useTex follows texFade to 0, so the layer fetches stop with the
 * look; uTexNear.x = 0 leaves both untouched (the pre-switch build). */
void texNearFade(float gd, float viewZ, inout GroundFades f) {
  if (uTexNear.x <= 0.0 || gd <= uTexNear.y) return;
  f.texFade = min(f.texFade, 1.0 - smoothstep(uTexNear.x, 2.0 * uTexNear.x, viewZ));
  f.useTex = f.useTex && viewZ < 2.0 * uTexNear.x;
}

/** The triplanar gate and the axis-plane weights for one fragment.
 * `uGroundB` = (triplanarDeg, triplanarRampDeg, triplanarMaxM, triplanarFadeM) from
 * `splat.render`. RL11h CP1.11h: the gate used to be a hard `slopeDeg > uGroundB.x`, so a
 * patch whose mesh slope crossed 40 deg switched its whole scan projection on at once -
 * that step is the far1 oval's rim and the camo edges over the far meadow, because the
 * side projections of a top-down photo read far darker than the scan itself (the X plane
 * `p.zy` is ~4x darker at far1; `?tk=TRIPX|TRIPY|TRIPZ` name them). And `axisW.y` went to
 * ZERO at triplanarDeg + triplanarRampDeg, so a 49 deg grass bank lost its own top-down
 * scan entirely and lost its soil read with it. Both are ramps now, and the top scan keeps
 * `splat.render.triplanarTopFloor` of itself on the steepest face. */
void groundTriplanar(vec3 meshNormal, float slopeDeg, float viewZ,
                     out float triMix, out vec3 planeW) {
  float triRamp = max(uGroundB.w, 1.0);
  triMix = smoothstep(uGroundB.x - uGroundB.y, uGroundB.x, slopeDeg) *
           (1.0 - smoothstep(uGroundB.z - triRamp, uGroundB.z + triRamp, viewZ));
  planeW = vec3(0.0, 1.0, 0.0);
  if (triMix <= 0.0) return;
  vec3 axisW = pow(abs(meshNormal), vec3(4.0));
  // a bank keeps its own top-down scan down to uTriTopFloor, never below it
  axisW.y *= mix(uTriTopFloor, 1.0,
                 1.0 - smoothstep(uGroundB.x, uGroundB.x + uGroundB.y, slopeDeg));
  // keep the two dominant planes: everything under the median weight ramps out
  float med = max(min(axisW.x, axisW.y), min(max(axisW.x, axisW.y), axisW.z));
  // a `step()` here dropped a plane outright at an iso-line, which is a hard rim on
  // every bank. Ramp over the lower half of the median instead (0.5 is the only literal
  // the config rule allows here, and it is the softer of the two knees).
  axisW *= smoothstep(med * 0.5, med, axisW);
  axisW /= max(axisW.x + axisW.y + axisW.z, 1e-5);
  planeW = mix(vec3(0.0, 1.0, 0.0), axisW, triMix);
}

/** Every distance blend, all smoothsteps (a hard cut at a fixed view distance
 * is an iso-distance contour of the camera):
 *   layer budget: 4 layers inside layersNearM, 2 by layersMidM, the runner-up
 *     never below GROUND_TWO_FLOOR (one layer is winner-takes-all plates);
 *   farMix: meso tile -> far tile from avgFromM (the detail ring R) to uFarScale;
 *   texFade: textured -> stored mean, reaching 0 exactly where useTex stops;
 *   hexMix / triHexMix: hex anti-repeat near only (faces: nearer still);
 *   triMix + planeW: triplanar on steep faces, at most the two dominant planes. */
void groundFades(GroundIn gi, float slopeDeg, float gd, out GroundFades f) {
  float viewZ = gi.viewZ;
  f.fade34 = 1.0 - smoothstep(uGroundA.x, max(uGroundA.y, uGroundA.x + GROUND_BAND_M), viewZ);
  f.fade2 = 1.0 - (1.0 - GROUND_TWO_FLOOR) *
          smoothstep(uGroundA.z, max(uGroundA.z, uGroundA.y) + GROUND_BAND_M, viewZ);
  f.farMix = smoothstep(uGroundC.z, max(uFarScale, uGroundC.z + 1.0), viewZ);
  f.texFade = 1.0 - smoothstep(uGroundC.z, uGroundC.w, viewZ);
  if (ABB(32)) f.texFade = 0.0;
  f.useTex = viewZ < uGroundC.w;
  texNearFade(gd, viewZ, f);
  f.hexMix = 1.0 - smoothstep(uHexB.x, uHexB.x + max(uHexB.y, 1.0), viewZ);
  f.triHexMix = 1.0 - smoothstep(max(uHexC.x - uHexC.y, 0.0), max(uHexC.x, 1.0), viewZ);
  groundTriplanar(gi.meshNormal, slopeDeg, viewZ, f.triMix, f.planeW);
  // cost-probe arms (debug/kills.ts `?tk=`): zero one fade term at a time.
  // The define is absent on every normal URL, so the block is preprocessed out.
#ifdef KILL_NOHEX
  f.hexMix = 0.0; f.triHexMix = 0.0;
#endif
#ifdef KILL_NOTRI
  f.triMix = 0.0; f.planeW = vec3(0.0, 1.0, 0.0);
#endif
/* RL11h CP1.11h plane probes (`?tk=TRIPX`, `TRIPY`, `TRIPZ`): force ONE triplanar plane
 * and read its box mean, which names the dark plane at a bank (CP1.11h step 1). */
#ifdef KILL_TRIPX
  f.triMix = 1.0; f.planeW = vec3(1.0, 0.0, 0.0);
#endif
#ifdef KILL_TRIPY
  f.triMix = 1.0; f.planeW = vec3(0.0, 1.0, 0.0);
#endif
#ifdef KILL_TRIPZ
  f.triMix = 1.0; f.planeW = vec3(0.0, 0.0, 1.0);
#endif
#ifdef KILL_LAY2
  f.fade34 = 0.0;
#endif
#ifdef KILL_NOTEX
  f.texFade = 0.0; f.useTex = false;
#endif
  // Cost-probe runtime arm (default uFlatPast 0 -> every stage everywhere,
  // the shipped path): past the flat line the ground is the stored-mean form
  // unless uStageMask re-admits a stage, so one boot prices every stage per band.
  if (!stageAt(2.0, gi.viewZ)) { f.hexMix = 0.0; f.triHexMix = 0.0; }
  if (!stageAt(4.0, gi.viewZ)) { f.triMix = 0.0; f.planeW = vec3(0.0, 1.0, 0.0); }
  if (!stageAt(8.0, gi.viewZ)) f.fade34 = 0.0;
  if (!stageAt(16.0, gi.viewZ)) { f.texFade = 0.0; f.useTex = false; }
  // L3 grass-cover cost arm (?gCover=1): in the uCoverArm.z..w band, where the
  // splat says the pixel is under a grass carpet (gd > uCoverArm.y), the near
  // blades hide the ground texture, so the hex anti-repeat and the 3rd/4th splat
  // layers drop there. Past uCoverArm.w the sward is sub-pixel and the ground
  // shows through the gaps, so it keeps full detail (the far/vista look). Inside
  // the band, or with the arm off (uCoverArm.x == 0), nothing changes - golden.
  if (uCoverArm.x > 0.0 && gd > uCoverArm.y && viewZ > uCoverArm.z && viewZ < uCoverArm.w) {
    f.hexMix = 0.0; f.triHexMix = 0.0; f.fade34 = 0.0;
  }
  // ?gCheap=1 cost arm: inside the blade ring (viewZ < radiusM) where the splat
  // says the pixel is under a dense sward (gd > thresh), every ground stage is
  // hidden by a blade, so the pixel is the stored floor colour (the macro tone
  // swing and the fine grain still run - they are ALU, not samplers).
  // Off (uCheapGrass.x == 0) leaves the shipped path untouched.
  if (uCheapGrass.x > 0.0 && gd > uCheapGrass.z && viewZ < uCheapGrass.y) {
    f.hexMix = 0.0; f.triHexMix = 0.0; f.triMix = 0.0; f.planeW = vec3(0.0, 1.0, 0.0);
    f.fade34 = 0.0; f.texFade = 0.0; f.useTex = false;
  }
}
