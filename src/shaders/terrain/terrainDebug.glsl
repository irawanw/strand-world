/* terrain/terrainDebug.glsl - `?dbg=N` views of the terrain (compiled only in
 * the STRAND_DEBUG_VIEWS variant). Each view replaces the lit colour with ONE
 * stage's own answer - no lighting, cloud, shore or fog unless named - so a
 * patch on screen can be traced to the stage that painted it. The view list,
 * by number, is in src/debug/debugViews.ts and docs/CODEMAP.md.
 * Groups: terrainDebugRules (1-5 splat), terrainDebugProbe (6-15 node/normal/
 * light/fog), terrainDebugBlend (16-31 blend and grids), terrainDebugFields
 * (32-50 fields, grass floor, moss, macro, NaN), terrainDebugReal (60-79 realism mode). */

struct TerrainDebugCtx {
  GroundOut go;
  GroundDebug dbg;
  TerrainLit tl;
  ShorePaint sp;
  vec3 col;       // albedo after every paint, before light
  vec3 lit;       // the normal lit colour
  float parentW;  // own -> parent normal weight
  vec4 nLow;      // raw LOW normal grid texel
  vec3 n;         // the shading normal the key term lights with (realism view 61)
};

/** Dev-only (RL1 CP1.3c): the world point __STRAND.shadowProbe() measured on the CPU, so view
 * 62 projects the SAME point the CPU projected. Written by the probe only; nothing else sets it. */
uniform vec3 uProbeWorld;

/** CP2.5c view 67 only: the metres of view depth the grey ramp spans (0 = black at the eye,
 * white at this distance). A debug ramp, not a tunable - it frames the 10-20 m blade-end band. */
const float BLADE_DEBUG_MAX_M = 50.0;

/** Layer id -> flat colour (order = config/materials.ts MATERIALS_V1).
 * RL3.1b: the three REAL-only rows (8 thatch, 9 litter, 10 scree) have colours too, so
 * `?dbg=1` can NAME them. Before this they fell into the grey fallback, which is also
 * "no runner-up", so the mode that is supposed to show them was blind to them.
 * snow (7) got its own near-white so grey stays reserved for "nothing there".
 * The trio reads as the earth family it is (brown / deep humus purple / pale stone),
 * each one a step away from the eight live colours it could be confused with. */
vec3 debugLayerColour(int layer) {
  if (layer == 0) return vec3(0.90, 0.20, 0.20); // grass_ground  red
  else if (layer == 1) return vec3(0.20, 0.85, 0.20); // forest_floor  green
  else if (layer == 2) return vec3(0.95, 0.90, 0.20); // dirt  yellow
  else if (layer == 3) return vec3(0.20, 0.35, 0.95); // gravel  blue
  else if (layer == 4) return vec3(0.90, 0.25, 0.90); // rock  magenta
  else if (layer == 5) return vec3(0.20, 0.85, 0.90); // cliff_rock  cyan
  else if (layer == 6) return vec3(0.95, 0.55, 0.15); // sand  orange
  else if (layer == 7) return vec3(0.95, 0.96, 0.98); // snow  near-white
  else if (layer == 8) return vec3(0.55, 0.30, 0.10); // meadow_thatch  brown (real)
  else if (layer == 9) return vec3(0.45, 0.15, 0.55); // forest_litter  humus purple (real)
  else if (layer == 10) return vec3(0.65, 0.75, 0.85); // scree  pale stone (real)
  return vec3(0.62, 0.62, 0.62); // grey: -1, no runner-up
}

/** White line along this node's border (width ~1.5 px). */
float debugNodeEdge() {
  vec2 nl = (vWorld.xz - uOrigin) / max(uSize, 1.0);
  float e = min(min(nl.x, 1.0 - nl.x), min(nl.y, 1.0 - nl.y));
  float w = max(fwidth(vWorld.x), fwidth(vWorld.z));
  return 1.0 - smoothstep(0.0, w * 1.5, e * uSize);
}

/** 1 winner layer, 2 runner-up share, 3 rule inputs (slope/curv/moist),
 * 4 runner-up layer, 5 scan slot (black = base scan). */
bool terrainDebugRules(int v, TerrainDebugCtx c, inout vec3 lit) {
  if (v == 1) lit = debugLayerColour(c.go.layerOut);
  else if (v == 2) lit = mix(vec3(0.03), vec3(1.0, 0.95, 0.25), clamp(c.go.secondWeight * 2.0, 0.0, 1.0));
  else if (v == 3) lit = vec3(clamp(c.go.ruleFields.x / 60.0, 0.0, 1.0),
                              clamp(c.go.ruleFields.y * 0.5 + 0.5, 0.0, 1.0),
                              clamp(c.go.ruleFields.z, 0.0, 1.0));
  else if (v == 4) lit = debugLayerColour(c.go.secondLayer);
  else if (v == 5) {
    float s = c.go.variantSlot;
    lit = s < 0.5 ? vec3(0.02)
        : (s < 1.5 ? vec3(1.0, 0.1, 0.1)
        : (s < 2.5 ? vec3(0.1, 1.0, 0.1)
        : (s < 3.5 ? vec3(0.15, 0.3, 1.0) : vec3(0.55, 0.55, 0.06))));
  } else return false;
  return true;
}

/** 6 node id, 7 shading normal, 8 height wrapped 16 m, 9 swash mask,
 * 10 caustic net, 11 albedo only, 12 light transfer (white albedo),
 * 13 key visibility, 14 scanned AO/roughness, 15 fog transmission. */
bool terrainDebugProbe(int v, TerrainDebugCtx c, inout vec3 lit) {
  vec3 dN = c.go.nrm;
  if (v == 6) lit = mix(lit, vec3(hash12(floor(uOrigin * 0.001)) * 0.618,
                                 fract(log2(max(uSize, 1.0)) * 0.37), 0.5), 0.5);
  else if (v == 7) lit = dN * 0.5 + 0.5;
  else if (v == 8) lit = vec3(fract(vWorld.y * 0.0625), 0.0, 0.0);
  else if (v == 9) lit = vec3(clamp(c.sp.sw.x * 3.333, 0.0, 1.0), c.sp.wet, c.sp.foam);
  else if (v == 10) lit = vec3(c.tl.depth > 0.0 ? clamp(c.tl.caustic * 0.25, 0.0, 1.0) : 0.0);
  else if (v == 11) lit = c.col;
  else if (v == 12) lit = hemiLambertAO(dN, vec3(1.0), uKeyDir, c.tl.keyAO, uSkyColor, uGroundColor, 1.0);
  else if (v == 13) lit = vec3((1.0 - c.tl.cloudShade) * mix(1.0, c.go.sr.y, GROUND_AO_ON_KEY));
  else if (v == 14) lit = vec3(c.go.sr.y, c.go.sr.x, 0.0);
  else if (v == 15) lit = exp2Fog(vec3(1.0), vViewZ, vec3(0.0), c.tl.fogD);
  else return false;
  return true;
}

/** 16 node + far-tile grids, 17 tile stream state, 18 stored mean, 19 textured
 * blend, 20 texFade, 21 selector, 22 top-K miss, 23 landform slope, 24 curvature,
 * 27-30 blend dump, 31 node borders only. */
bool terrainDebugBlend(int v, TerrainDebugCtx c, inout vec3 lit) {
  GroundDebug d = c.dbg;
  if (v == 16) {
    float farTileM = max(uMatTile[0].y, 0.05); // layer 0's far tile as reference cell
    vec2 fc = abs(fract(vWorld.xz / farTileM) - 0.5);
    float wpx = max(fwidth(vWorld.x), fwidth(vWorld.z));
    lit = mix(lit, vec3(1.0), debugNodeEdge());
    lit = mix(lit, vec3(1.0, 0.0, 1.0), 1.0 - smoothstep(0.0, wpx * 1.5, (0.5 - max(fc.x, fc.y)) * farTileM));
  } else if (v == 17) {
    vec3 st = uTileState.x < 0.5 ? vec3(0.10, 0.65, 0.15)
        : (uTileState.x < 1.5 ? vec3(0.85, 0.08, 0.08) : vec3(0.95, 0.75, 0.10));
    st.b = clamp(uTileState.y / 2000.0, 0.0, 1.0);
    lit = mix(st, vec3(1.0), debugNodeEdge());
  } else if (v == 18) lit = d.avg;
  else if (v == 19) lit = d.tex;
  else if (v == 20) lit = vec3(d.fade);
  else if (v == 21) lit = vec3(clamp(d.sel.x / 4.0, 0.0, 1.0), clamp(d.sel.y / 8.0, 0.0, 1.0), clamp(d.sel.z, 0.0, 1.0));
  else if (v == 22) lit = vec3(d.fifth * 20.0);
  else if (v == 23) lit = vec3(clamp(d.landSlope / 60.0, 0.0, 1.0));
  else if (v == 24) lit = vec3(clamp(d.curv * 0.5 + 0.5, 0.0, 1.0));
  else if (v == 27) lit = vec3(d.useTex, d.n / 4.0, clamp(d.hs, 0.0, 1.0));
  else if (v == 28) lit = vec3(d.fade, clamp(d.hs, 0.0, 1.0), clamp(d.tex.r, 0.0, 1.0) * 0.5);
  else if (v == 29) lit = d.weights.xyz;
  else if (v == 30) lit = vec3(d.weights.w, d.layers.x / 8.0, d.layers.y / 8.0);
  else if (v == 31) lit = vec3(debugNodeEdge());
  else return false;
  return true;
}

/** 32 forest field, 33 grass tint weight, 34 floor colour, 35 layer grass
 * density, 36 light transfer (dark albedo), 37 sun N.L, 38 ambient, 39 normal y
 * stretched, 40 own->parent normal weight, 41 macro (x, dry), 42 xz/64,
 * 43 xz 1 m, 44 macro step, 45 xz 2 m, 46 NaN paint, 47 albedo, 48/49 LOW
 * normal slope (parent / own), 50 moss mask. */
bool terrainDebugFields(int v, TerrainDebugCtx c, inout vec3 lit) {
  // 69 (CP2.10): view depth as grey over 0-100 m - places the 38/42 m hand-over
  // boxes at h1. (?dbg=64 was asked for; 64 is the cascade depth ramp, CP2.5c.)
  if (v == 69) { lit = vec3(clamp(vViewZ / 100.0, 0.0, 1.0)); return true; }
  GroundDebug d = c.dbg;
  vec3 dN = c.go.nrm;
  if (v == 32) lit = vec3(d.forest);
  else if (v == 33) lit = vec3(d.gd);
  else if (v == 34) lit = d.grassCol;
  else if (v == 35) lit = vec3(d.dens * 0.5);
  else if (v == 36) lit = hemiLambertAO(dN, vec3(0.12), uKeyDir, c.tl.keyAO, uSkyColor, uGroundColor, 1.0);
  else if (v == 37) lit = vec3(max(dot(dN, normalize(uKeyDir)), 0.0) * 2.0);
  else if (v == 38) lit = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * dN.y) * 2.0;
  else if (v == 39) lit = vec3(pow(clamp(dN.y, 0.0, 1.0), 12.0));
  else if (v == 40) lit = vec3(c.parentW);
  else if (v == 41) lit = vec3(d.m.x * 0.5 + 0.5, d.m.y * 0.5 + 0.5, 0.0);
  else if (v == 42) lit = vec3(fract(d.xz.x / 64.0), fract(d.xz.y / 64.0), 0.0);
  else if (v == 43) lit = vec3(fract(d.xz.x), fract(d.xz.y), 0.0);
  else if (v == 44) lit = vec3(clamp(d.macroStep * 200.0, 0.0, 1.0));
  else if (v == 45) lit = vec3(fract(d.xz.x * 0.5), fract(d.xz.y * 0.5), 0.0);
  else if (v == 46) lit = (any(isnan(lit)) || any(isinf(lit))) ? vec3(1.0, 0.0, 1.0) : lit * 0.15;
  else if (v == 47) lit = c.col;
  else if (v == 48 || v == 49) {
    vec3 nn = unpackNormal(v == 48 ? c.nLow.zw : c.nLow.xy);
    lit = vec3(clamp(degrees(atan(length(nn.xz), max(nn.y, 1e-5))) / 60.0, 0.0, 1.0));
  } else if (v == 50) lit = vec3(d.moss);
  else return false;
  return true;
}

/** 60 the shadow cascade bands (realism R1 CP1.2): red = cascade 0, green = 1, blue = 2,
 * split at uShadowSplit.x / .y. It reads the SAME uniform the shadow term will read (Recipe
 * I step 2: never a copy), so a band edge on screen is exactly where the shader will hand
 * the map over - and where the blend band of .w metres will sit. */
/** 61 the shadow LOOKUP (realism R1 CP1.3): red = no cascade map holds this point at all,
 * green = the coverage the shading would use (bright = lit, dark = shadowed), blue = which
 * cascade answered. Red everywhere means the world-to-map transform is wrong; no red and no
 * dark means the maps are empty, which are two different bugs with the same symptom. It calls
 * the same `shadowProbe` that reads the same uniforms as the shading (Recipe I). */
/* 68 (planner fc222be, RL2.5c-3): the stand-in weight itself, `siK = gd x (1 - cover)` -
 * exactly what RL2.5c-2's tint and RL2.5c-3's mottle are multiplied by. White = this ground
 * IS standing in for the canopy, black = it is the floor under blades (cover 1) or ground
 * the grass paint never claimed (gd 0). Read it WITH `?blades=0` (the blade kinds gone):
 * where siK is dark WITH blades and bright without them, the blades own the pixel and the
 * term is alive but occluded, not dead - the distinction RL2.5c-2's "byte-identical at c1"
 * left open, and the one the band mask cannot make (blades and ground both read green). */
/* terrainDebugReal views (notes kept out of the body so it stays under the function cap;
 * the program is unchanged):
 * - 60: which shadow cascade (red 0, green 1, blue 2).
 * - 61: the shadow probe at this pixel.
 * - 62: does the FRAGMENT SHADER's uShadowVP1 hold the matrix U holds? `uProbeWorld` is the
 *   world point __STRAND.shadowProbe() measured on the CPU (the ground under the screen
 *   centre), so the whole frame answers at once: GREEN = the GPU's projection of it is
 *   inside [0,1] like the CPU's, RED = it is not, i.e. the program's matrix differs (CP1.3c).
 * - 63: the world position the shading hands the shadow lookup, at 1 cycle / 100 m. It must
 *   slide smoothly; blocky, static or saturated colour means vWorld is not world space.
 * - 64: the view depth the cascade choice uses, ramped over the far split (uShadowSplit.z,
 *   160 m). Black at the eye, white at the cascade-2 edge.
 * - 65 (CP1.8): lib/horizon.glsl's answer for this point and the current sun - white = the
 *   sun clears the DEM skyline, dark = a mountain owns it. `?rk=HORIZON` -> white.
 * - 66 (CP1.9s): the SKY half of the same map - the fraction of the dome this point sees
 *   (the ambient multiplier). Crest white, hollow grey; flat white = the bake never ran.
 * - 67 (CP2.5c): view depth as grey over 0-50 m, the band of the blade fade and the canopy
 *   stand-in (lib/bladeCover.glsl): a pixel the stand-in changed must read past the fade
 *   start (7.35 m = code 37).
 * - 68: grass cover x (1 - blade cover) - where the stand-in carries the canopy.
 * - 70 (RL2.11e): the depth checker detector. `fract(viewZ / 20 m)` turns any pixel-to-pixel
 *   depth alternation into speckle, while a single surface reads as a smooth band. */
bool terrainDebugReal(int v, TerrainDebugCtx c, inout vec3 lit) {
  if (v == 60) {
    int i = vViewZ < uShadowSplit.x ? 0 : (vViewZ < uShadowSplit.y ? 1 : 2);
    lit = i == 0 ? vec3(1.0, 0.0, 0.0) : (i == 1 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
    return true;
  }
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
  if (v == 61) {
    vec3 q = shadowProbe(vWorld, c.n, vViewZ);
    lit = vec3(1.0 - q.x, q.y, q.z);
    return true;
  }
  if (v == 62) {
    vec4 q = uShadowVP1 * vec4(uProbeWorld, 1.0);
    vec3 s = q.xyz / q.w;
    bool inside = s.x >= 0.0 && s.x <= 1.0 && s.y >= 0.0 && s.y <= 1.0 && s.z >= 0.0 && s.z <= 1.0;
    lit = inside ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    return true;
  }
#endif
  if (v == 63) {
    lit = vec3(fract(vWorld.xz * 0.01), 0.0);
    return true;
  }
  if (v == 64) {
    lit = vec3(vViewZ / uShadowSplit.z, 0.0, 0.0);
    return true;
  }
  if (v == 65) {
    lit = vec3(horizonShade(vWorld.xz, uSunDir));
    return true;
  }
  if (v == 66) {
    lit = vec3(horizonSkyVis(vWorld.xz));
    return true;
  }
  if (v == 67) {
    lit = vec3(clamp(vViewZ / BLADE_DEBUG_MAX_M, 0.0, 1.0));
    return true;
  }
  if (v == 68) {
    lit = vec3(clamp(c.go.grassCover * (1.0 - bladeCoverAt(vViewZ)), 0.0, 1.0));
    return true;
  }
  if (v == 70) {
    lit = vec3(fract(vViewZ / 20.0));
    return true;
  }
  return false;
}

vec3 terrainDebugView(int v, TerrainDebugCtx c) {
  vec3 lit = c.lit;
  if (terrainDebugRules(v, c, lit)) return lit;
  if (terrainDebugProbe(v, c, lit)) return lit;
  if (terrainDebugBlend(v, c, lit)) return lit;
  if (terrainDebugReal(v, c, lit)) return lit;
  terrainDebugFields(v, c, lit);
  return lit;
}
