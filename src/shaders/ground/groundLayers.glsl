/* ground/groundLayers.glsl - sample ONE material layer at one place.
 *
 * Every reader returns the same five things: linear albedo, height ramp,
 * tangent normal xy (or a world normal for triplanar), scanned (roughness, AO),
 * and the scan slot it drew (0 = the layer's base scan) for debug view 5.
 * Forms, cheapest last:
 *   groundLayerHex        three hex-cell copies (Mikkelsen, "Practical
 *                         Real-Time Hex-Tiling", JCGT 2022) with variant scans
 *   groundLayerTriplanar  the same on the two dominant axis planes (faces)
 *   groundLayerSample     ground plane: hex near, per-cell rotation far, and a
 *                         blend of the two RESULTS across the handover
 *   groundLayer           one plain fetch at a uv
 * Albedo bytes are sRGB, every other channel linear, so the decode is here on
 * RGB only (an sRGB format would decode the height ramp too).
 * How to change safely: albedo, height, normal AND roughness/AO must use the same
 * weights and uvs; an AO read on a different grid prints that grid into the light. */

/** ~30 m biome colour drift, 0..1. Twin of biomeShift() in world/materials/warp.ts. */
float biomeShift(vec2 p, vec2 periodM) {
  return 0.5 +
    (sin(6.28318530718 * (0.6 * p.x + 0.8 * p.y) / periodM.x) +
     0.5 * sin(6.28318530718 * (-0.87 * p.x + 0.5 * p.y) / periodM.y)) / 3.0;
}

/** Exact sRGB -> linear, per channel. */
vec3 groundSrgb(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

/** Canopy slope cut: nothing stands on a flank. CPU twin MaterialFields.forestSlopeCut. */
float forestSlopeCut(float slopeDeg) {
  return 1.0 - smoothstep(uForestSlope.x, uForestSlope.x + uForestSlope.y, slopeDeg);
}

/** Signed curvature -1..1 (+ convex), baked per world position into uHeight.a
 * by workers/terrainJob.ts with the CPU rule bake's own taps, so tile and LOD
 * borders carry the same number (differencing here broke at every border). */
float groundCurvature(vec2 tex) {
  return texture2D(uHeight, tex).a;
}

/** Ground-plane uv with the per-cell anti-repeat: one of four 90 deg rotations
 * and a mirror for a share of cells (the only changes that keep tile edges on
 * integer uv, so neighbours still meet at a wrap), plus a slow seamless drift. */
vec2 groundUv(vec2 p, float tileM, float flipShare) {
  vec2 cell = floor(p / tileM);
  float h = hash12(cell);
  vec2 local = p - cell * tileM;
  vec2 q = local;
  if (h >= 0.25) {
    q = (h < 0.5) ? vec2(-local.y, local.x) : ((h < 0.75) ? -local : vec2(local.y, local.x));
  }
  if (h > 1.0 - flipShare) q.x = -q.x;
  vec2 drift = vec2(gNoise(p / (tileM * 5.0)), gNoise(p / (tileM * 5.0) + 17.31)) - 0.5;
  return q / tileM + drift * 0.24;
}

/** One plain fetch of `layer` at `uv`. Only the hex frame switches scans, so
 * the slot is always 0 here. */
void groundLayer(int layer, vec2 uv, out vec3 alb, out float hgt, out vec2 nxy, out vec2 sr,
                 out float slotOut) {
  vec3 at = vec3(uv, float(layer));
  slotOut = 0.0;
  // cost-probe arms: `?tk=NORM` drops the detail (normal + height) read and
  // keeps albedo and (roughness, AO); `?tk=SRAO` drops the (roughness, AO) read
  // and keeps the other two. The uv stays live through the fetches that remain,
  // and every output is still written, so an arm prices its own sampler set.
#ifdef KILL_NORM
  nxy = vec2(0.0);
  hgt = 0.5;
#else
  nxy = texture2D(uMatDetail, at).xy * 2.0 - 1.0;
  hgt = texture2D(uMatDetail, at).b;
#endif
  alb = groundSrgb(texture2D(uMatAlbedo, at).rgb) * uMatTint[layer];
#ifdef KILL_SRAO
  sr = vec2(0.6, 1.0);
#else
  sr = texture2D(uMatSRAO, at).rg;
#endif
}

/** Which scan a hex cell shows: a smooth value-noise field at the cell centre
 * (one scan per irregular 10-30 m patch) plus a per-cell hash of +-uVarJitter/2,
 * so a patch border is ragged at cell scale instead of a clean iso-line. */
void groundSlice(int layer, vec2 cellM, out float slice, out float slot) {
#ifdef KILL_VARIANT
  // cost-probe arm (`?tk=VARIANT`, CP1.11g): every hex cell shows the layer's OWN scan,
  // so this arm prices the variant patches themselves - the 22 m noise patches whose
  // `floor()` edge is a hard rim, and the pivot that pulls each variant onto the base.
  slice = float(layer);
  slot = 0.0;
  return;
#endif
  /* P2a-R (docs/P2_REAL_GROUND.md, the foggy-pine-trail way: two surfaces, one weight):
   * inside the walked strip the dirt and pebble rows show the SCANNED trail surface -
   * the same hex frame, mip chain, normal, roughness and AO any other ground gets -
   * instead of a painted procedural grain. Unarmed the table is (0, .) and nothing here
   * moves, so every live pixel is the pixel it was. */
  vec2 ts = uMatTrailScan[layer];
  // `?tk=TRAILSCAN` prices the scanned tread with the frame still computed (P3j item 2).
#ifndef KILL_TRAILSCAN
  if (ts.x > 0.0 && gTrailSet && gTrail.edge > ts.y) {
    slice = ts.x - 1.0;
    slot = 1.0;
    return;
  }
#endif
  vec2 vt = uMatVar[layer];
  if (vt.y < 1.5) {
    slice = float(layer);
    slot = 0.0;
    return;
  }
  float n = gNoise(cellM / VARIANT_PATCH_M + float(layer) * 7.13) * 0.7 +
            gNoise(cellM / (VARIANT_PATCH_M * 0.37) + 3.1) * 0.3;
  float jit = (hexHash(cellM / 8.0 + float(layer) * 3.7).x - 0.5) * uVarJitter;
  float u = clamp((n - 0.5) * 2.2 + 0.5 + jit, 0.0, 0.999);
  slot = floor(u * vt.y);
  slice = slot < 0.5 ? float(layer) : vt.x + slot - 1.0;
}
