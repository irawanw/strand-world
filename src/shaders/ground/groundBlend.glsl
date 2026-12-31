/* ground/groundBlend.glsl - stage 2 of groundShade: blend the picked layers.
 *
 * Two accumulators run side by side so texFade can mix them without a contour:
 *   textured: each slot's fetched sample x w2 (rule weight x slot fade, height-
 *     sharpened near: McCutcheon "Advanced Texture Blending" with the cut rule
 *     s_i = max(w_i + h_i * sharp - (max_j w_j - cut), 0))
 *   stored mean: every slot's measured mean colour/roughness/AO at its FULL rule
 *     weight (no fetch; dropping slots there made far blends winner-takes-all).
 * Cost: past avgToM nothing is fetched (useTex false). The dominant slot inside
 * the far ramp samples both tile sizes and mixes the RESULTS (a uv rescale by
 * distance would make the texture swim as the camera walks). Hex runs on the
 * two dominant slots only. Budget gate: `npm run bench:3060` ground pass <= 3 ms. */

/** The distance budget's weight of slot i (rank, not material id). */
float groundSlotFade(int i, GroundFades f) {
  return ABB(16) ? 1.0 : (i == 0 ? 1.0 : (i == 1 ? f.fade2 : f.fade34));
}

/** One textured slot: triplanar on a face, a dual-scale ground sample inside
 * the far ramp (dominant slot only), else one ground sample. */
void groundSlotSample(int i, int layer, GroundIn gi, GroundFades f,
                      out vec3 la, out float lh, out vec3 lnWorld, out vec2 lsr, out float lSlot) {
  vec2 lnxy;
  float tileNear = uMatTile[layer].x;
  float layerHex = i < 2 ? f.hexMix : 0.0;
  if (f.triMix > 0.0) {
    groundLayerTriplanar(layer, gi.world, f.planeW, f.triHexMix, la, lh, lnWorld, lsr, lSlot);
  } else if (f.farMix > 0.02 && f.farMix < 0.98 && i == 0) {
    vec3 fbA;
    float fbH;
    vec2 fbN;
    vec2 fbS;
    float fbSlot;
    groundLayerSample(layer, gi.world.xz, tileNear, layerHex, la, lh, lnxy, lsr, lSlot);
    groundLayerSample(layer, gi.world.xz, uMatTile[layer].y, layerHex, fbA, fbH, fbN, fbS, fbSlot);
    la = mix(la, fbA, f.farMix);
    lh = mix(lh, fbH, f.farMix);
    lsr = mix(lsr, fbS, f.farMix);
    lnxy = mix(lnxy, fbN, f.farMix);
    lnWorld = vec3(lnxy.x, sqrt(max(0.0, 1.0 - dot(lnxy, lnxy))), lnxy.y);
  } else {
    groundLayerSample(layer, gi.world.xz, tileNear, layerHex, la, lh, lnxy, lsr, lSlot);
    lnWorld = vec3(lnxy.x, sqrt(max(0.0, 1.0 - dot(lnxy, lnxy))), lnxy.y);
  }
}

void groundBlendLayers(GroundIn gi, GroundRules gr, GroundFades f, out GroundBlend b) {
  b.hs = 0.0;
  b.alb = vec3(0.0);
  b.det = vec3(0.0);
  b.sr = vec2(0.0);
  b.srW = vec2(0.0);
  b.avg = vec3(0.0);
  b.avgSR = vec3(0.0);
  b.variantSlot = 0.0;
  // the strongest faded rule weight, known before any fetch (the cut rule needs it)
  float wMax = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++) {
    if (i >= gr.n) break;
    wMax = max(wMax, gr.weights[i] * groundSlotFade(i, f));
  }
  float bestW2 = -1.0;
  // the sharpening is a NEAR effect: far, the height channel is a texel wide and
  // would draw a hard iso-weight contour instead of sharpening an edge
  float sharp = ABB(1) ? 0.0 : 1.0 - smoothstep(BLEND_SHARP_NEAR_M, BLEND_SHARP_FAR_M, gi.viewZ);
  for (int i = 0; i < SPLAT_TOP; i++) {
    if (i >= gr.n) break;
    int layer = int(gr.layerIds[i]);
    float wAvg = gr.weights[i];
    b.avg += uMatAvgCol[layer].rgb * uMatTint[layer] * wAvg;
    b.avgSR += vec3(uMatAvgRough[layer], uMatAvgCol[layer].a, 1.0) * wAvg;
    float w = gr.weights[i] * groundSlotFade(i, f);
    if (w <= 0.0) continue;
    if (!f.useTex) continue;
    vec3 la;
    float lh;
    vec3 lnWorld;
    vec2 lsr;
    float lSlot;
    groundSlotSample(i, layer, gi, f, la, lh, lnWorld, lsr, lSlot);
    float wSharp = max(w + lh * uMatHBlend[layer] * sharp - wMax + uGroundA.w * sharp, 0.0);
    float w2 = mix(w, wSharp, sharp);
    if (ABB(2)) la = uMatAvgCol[layer].rgb * uMatTint[layer];
    b.hs += w2;
    if (w2 > bestW2) {
      bestW2 = w2;
      b.variantSlot = lSlot;
    }
    b.alb += la * w2;
    b.det += lnWorld * w2;
    b.sr += lsr * w2;
    b.srW += vec2(w2);
  }
  b.hs = max(b.hs, 1e-4);
}

/** Mix textured and stored mean by texFade; the far stored mean gets a slow
 * 300/520 m world-XZ tint (otherwise a far hillside is one flat plate with a
 * hard line wherever the rule mix changes). The normal takes the texture
 * detail fully within 8 m, easing to GROUND_NORMAL_DETAIL by 40 m. */
void groundResolve(GroundIn gi, GroundRules gr, GroundFades f, GroundBlend b,
                   inout GroundOut go, inout GroundDebug dbg) {
  float avgW = max(b.avgSR.z, 1e-4);
  vec2 xz = gi.world.xz;
  float avgN = biomeShift(xz, vec2(300.0, 520.0)) + biomeShift(xz, vec2(520.0, 300.0)) - 1.0;
  vec3 avgTint = mix(vec3(0.78, 0.88, 1.24), vec3(1.22, 1.05, 0.82),
                     clamp(avgN * 0.5 + 0.5, 0.0, 1.0));
  dbg.avg = b.avg / avgW;
  dbg.weights = vec4(gr.weights[0], gr.weights[1], gr.weights[2], gr.weights[3]);
  dbg.layers = vec4(gr.layerIds[0], gr.layerIds[1], gr.layerIds[2], gr.layerIds[3]);
  dbg.hs = b.hs;
  dbg.n = float(gr.n);
  dbg.useTex = f.useTex ? 1.0 : 0.0;
  dbg.tex = b.alb / b.hs;
  dbg.fade = f.texFade;
  dbg.sel = vec3(b.variantSlot, float(go.layerOut),
                 dot(uMatTint[go.layerOut], vec3(0.2126, 0.7152, 0.0722)));
  go.variantSlot = b.variantSlot;
  go.albedo = mix(b.avg / avgW, b.alb / b.hs, f.texFade);
  if (!OFFB(1)) go.albedo *= mix(vec3(1.0), avgTint, GROUND_AVG_NOISE * f.farMix);
  float nDetail = mix(1.0, GROUND_NORMAL_DETAIL,
                      smoothstep(GROUND_NORMAL_FULL_M, GROUND_NORMAL_FAR_M, gi.viewZ));
  go.nrm = normalize(mix(gi.meshNormal, b.det / b.hs, nDetail * f.texFade));
  go.sr = mix(b.avgSR.xy / avgW, b.sr / max(b.srW.x, 1e-4), f.texFade);
}
