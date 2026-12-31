/* ground/groundLayerForms.glsl - the anti-repeat forms of one layer read:
 * hex-tiled, triplanar, and the ground-plane sampler that hands hex over to the
 * per-cell form. See ground/groundLayers.glsl for the shared contract. */

/** Albedo of one hex copy through its slice pivot (pulls a variant scan onto
 * its base layer's mean and spread), clamped >= 0 (a negative bias would
 * otherwise feed sqrt(negative) = NaN into the luminance weight). */
vec3 groundHexAlbedo(vec2 s, float l) {
  return max(groundSrgb(texture2D(uMatAlbedo, vec3(s, l)).rgb) * uMatVarGain[int(l)] +
             uMatVarBias[int(l)], vec3(0.0));
}

/** The layer through the hex frame (lib/hextile.glsl): three rotated, offset
 * copies, each from the scan its cell picked, blended by w^uHexA.z x luminance
 * (the paper's weights, in sqrt space where its constants were tuned). Variant
 * scans only on the NEAR tile: on the far tile one hex cell is as big as a
 * variant patch and every cell would flip scans (a honeycomb). */
void groundLayerHex(
    int layer, vec2 p, float tileM, out vec3 alb, out float hgt, out vec2 nxy, out vec2 sr,
    out float slotOut) {
  vec3 w;
  vec2 s1, s2, s3, v1, v2, v3;
  mat2 r1, r2, r3;
  // hexFrame works in FRAME units; one texture tile stays tileM metres across
  float k = hexUvScale(uHexA.y);
  hexFrameIds(p / (tileM * k), w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
  s1 *= k;
  s2 *= k;
  s3 *= k;
  float cellToM = tileM * k;
  bool nearTile = tileM < uMatTile[layer].x * 1.5;
  float l1 = float(layer), l2 = float(layer), l3 = float(layer);
  float k1 = 0.0, k2 = 0.0, k3 = 0.0;
  if (nearTile && !ABB(8)) {
    groundSlice(layer, hexCen(v1) * cellToM, l1, k1);
    groundSlice(layer, hexCen(v2) * cellToM, l2, k2);
    groundSlice(layer, hexCen(v3) * cellToM, l3, k3);
  }
  vec3 a1 = groundHexAlbedo(s1, l1);
  vec3 a2 = groundHexAlbedo(s2, l2);
  vec3 a3 = groundHexAlbedo(s3, l3);
#ifdef KILL_NORM
  // cost-probe arm (`?tk=NORM`): the three detail reads of the hex frame go,
  // the three albedo reads stay; the neutral texel keeps height 0.5 and a flat
  // normal, so the blend and the shading normal are still produced.
  vec3 d1 = vec3(0.5);
  vec3 d2 = vec3(0.5);
  vec3 d3 = vec3(0.5);
#else
  vec3 d1 = texture2D(uMatDetail, vec3(s1, l1)).rgb;
  vec3 d2 = texture2D(uMatDetail, vec3(s2, l2)).rgb;
  vec3 d3 = texture2D(uMatDetail, vec3(s3, l3)).rgb;
#endif
  vec3 lum = sqrt(vec3(
    dot(a1, vec3(0.299, 0.587, 0.114)),
    dot(a2, vec3(0.299, 0.587, 0.114)),
    dot(a3, vec3(0.299, 0.587, 0.114))));
  vec3 W = mix(vec3(1.0), lum, 0.6) * pow(w, vec3(uHexA.z));
  W /= max(W.x + W.y + W.z, 1e-5);
  slotOut = W.x >= W.y ? (W.x >= W.z ? k1 : k3) : (W.y >= W.z ? k2 : k3);
  alb = max(W.x * a1 + W.y * a2 + W.z * a3, vec3(0.0)) * uMatTint[layer];
  hgt = dot(W, vec3(d1.b, d2.b, d3.b));
  // each copy's normal comes back rotated by its own cell rotation
  nxy = r1 * (d1.xy * 2.0 - 1.0) * W.x + r2 * (d2.xy * 2.0 - 1.0) * W.y +
        r3 * (d3.xy * 2.0 - 1.0) * W.z;
#ifdef KILL_SRAO
  // cost-probe arm (`?tk=SRAO`): the three (roughness, AO) reads go; albedo and
  // detail stay fetched, and the shipped means' roughness/AO stand in.
  sr = vec2(0.6, 1.0);
#else
  sr = texture2D(uMatSRAO, vec3(s1, l1)).rg * W.x + texture2D(uMatSRAO, vec3(s2, l2)).rg * W.y +
       texture2D(uMatSRAO, vec3(s3, l3)).rg * W.z;
#endif
}

/** One triplanar plane: hex near (hexMix > 0.02), per-cell otherwise. */
void groundPlane(int layer, vec2 uv, float tileM, float hexMix,
                 out vec3 a, out float h, out vec2 nxy, out vec2 s, out float k) {
  if (hexMix > 0.02) groundLayerHex(layer, uv, tileM * 2.0, a, h, nxy, s, k);
  else groundLayer(layer, groundUv(uv, tileM, 0.0), a, h, nxy, s, k);
}

/** The layer on the three axis planes (detail follows a face instead of
 * smearing down it). Planes with zero weight are not sampled; the caller keeps
 * at most two. Each plane's tangent normal maps back with the face's own sign. */
void groundLayerTriplanar(
    int layer, vec3 p, vec3 w, float hexMix,
    out vec3 alb, out float hgt, out vec3 nWorld, out vec2 sr, out float slotOut) {
  float tileM = uMatTile[layer].x;
  vec3 a1 = vec3(0.0), a2 = vec3(0.0), a3 = vec3(0.0);
  float h1 = 0.0, h2 = 0.0, h3 = 0.0;
  vec2 n1xy = vec2(0.0), n2xy = vec2(0.0), n3xy = vec2(0.0);
  vec2 s1 = vec2(0.0), s2 = vec2(0.0), s3 = vec2(0.0);
  float k1 = 0.0, k2 = 0.0, k3 = 0.0;
  if (w.x > 0.0) groundPlane(layer, p.zy, tileM, hexMix, a1, h1, n1xy, s1, k1);
  if (w.y > 0.0) groundPlane(layer, p.xz, tileM, hexMix, a2, h2, n2xy, s2, k2);
  if (w.z > 0.0) groundPlane(layer, p.xy, tileM, hexMix, a3, h3, n3xy, s3, k3);
  alb = a1 * w.x + a2 * w.y + a3 * w.z;
  hgt = h1 * w.x + h2 * w.y + h3 * w.z;
  sr = s1 * w.x + s2 * w.y + s3 * w.z;
  slotOut = w.x >= w.y ? (w.x >= w.z ? k1 : k3) : (w.y >= w.z ? k2 : k3);
  vec3 s = sign(p);
  nWorld = normalize(
    vec3(s.x, -n1xy.y, -n1xy.x) * w.x +
    vec3(-n2xy.x, s.y, -n2xy.y) * w.y +
    vec3(-n3xy.x, -n3xy.y, s.z) * w.z);
}

/** One layer on the GROUND plane at one tile size: hex where the repeat is
 * resolvable, per-cell beyond, and a blend of the two results across the
 * handover (a rotation step at every cell edge would otherwise be a grid line). */
void groundLayerSample(
    int layer, vec2 p, float tileM, float hexMix,
    out vec3 alb, out float hgt, out vec2 nxy, out vec2 sr, out float slotOut) {
  if (ABB(4)) { // A/B: plain world uv, no anti-repeat frame at all
    groundLayer(layer, p / max(tileM, 1e-3), alb, hgt, nxy, sr, slotOut);
    slotOut = 0.0;
    return;
  }
  if (hexMix > 0.02) {
    groundLayerHex(layer, p, tileM, alb, hgt, nxy, sr, slotOut);
    if (hexMix < 1.0) {
      vec3 pa;
      float ph;
      vec2 pnxy;
      vec2 psr;
      float plainSlot; // the per-cell form never switches scan
      groundLayer(layer, groundUv(p, tileM, uGroundC.x), pa, ph, pnxy, psr, plainSlot);
      alb = mix(pa, alb, hexMix);
      hgt = mix(ph, hgt, hexMix);
      nxy = mix(pnxy, nxy, hexMix);
      sr = mix(psr, sr, hexMix);
    }
  } else {
    groundLayer(layer, groundUv(p, tileM, uGroundC.x), alb, hgt, nxy, sr, slotOut);
  }
}
