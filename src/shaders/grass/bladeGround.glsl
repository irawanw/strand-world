/* grass/bladeGround.glsl - stage 3: the ground under the blade, and the
 * density draw.
 *
 * Reads: bl.xz, bl.d, bl.isTussock, bl.k.z; the patch atlases (or the NEAR tile).
 * Writes: bl.groundY, bl.gN, bl.atlasA, bl.atlasB, bl.macro.
 * Returns false on sea / too-steep ground, or when the density draw rejects.
 * Invariant: the height is `cutsBlend` of the patch's three LOD-cut channels,
 *   the exact expression terrain.vert evaluates at the same XZ, so a blade can
 *   never float above or sink under the ground while the cuts cross-fade. The
 *   channels are stored MINUS iBaseY (RGBA16F has 11 mantissa bits: an absolute
 *   700 m height would quantise to ~0.35 m steps).
 * How to change safely: keep the atlas fetch identical to the CPU twin
 *   `sampleBlock` in src/world/scatter/grass.ts. */

#ifdef NEAR
/** NEAR: the CPU-baked tile (height, normal xz, density), bilinear between
 * texel centres. No cut blend: inside the window the terrain draws the full cut. */
void bladeGroundSample(inout Blade bl) {
  vec2 tuv = clamp((bl.xz - uTileOrigin) * uTileUvPerM + uTileHalf,
                   uTileHalf, vec2(1.0) - uTileHalf);
  vec4 t = texture2D(uNearTile, tuv);
  bl.atlasA = t; // the density draw reads .a
  bl.atlasB = vec4(0.0); // no scan chroma: the NEAR soil is meadowBase
  bl.groundY = t.r + uTileBaseY;
  bl.gN = normalize(vec3(t.g, 1.0, t.b));
}
#else
/** Patch atlas: bilinear in the patch's 9x9 grid (texel i = local i * stepM),
 * slope from one sample over in x and z, clamped to the block so a blade in the
 * patch's last half-metre never reads its neighbour's ground. */
void bladeGroundSample(inout Blade bl) {
  float stepM = uPatchM / (uGridN - 1.0);
  vec2 guv = clamp((bl.xz - iOriginXZ) / stepM + 0.5, vec2(0.5), vec2(uGridN - 0.5));
  vec2 base = iBlockAB.xy * uAtlasScale;
  vec2 bs = uAtlasScale;
  bl.atlasA = texture2D(uAtlasA, base + guv * bs);
  bl.atlasB = texture2D(uAtlasB, iBlockAB.zw * uAtlasScale + guv * bs);
  bl.groundY = cutsBlend(bl.atlasA.rgb, bl.xz, uCamXZ) + iBaseY;
  vec2 gxE = min(guv + vec2(1.0, 0.0), vec2(uGridN - 1.0));
  vec2 gzE = min(guv + vec2(0.0, 1.0), vec2(uGridN - 1.0));
  float hx = cutsBlend(texture2D(uAtlasA, base + gxE * bs).rgb,
                       bl.xz + vec2(stepM, 0.0), uCamXZ) + iBaseY;
  float hz = cutsBlend(texture2D(uAtlasA, base + gzE * bs).rgb,
                       bl.xz + vec2(0.0, stepM), uCamXZ) + iBaseY;
  bl.gN = normalize(vec3(-(hx - bl.groundY) / stepM, 1.0, -(hz - bl.groundY) / stepM));
}
#endif

/** Density draw: the ground's own rule (atlas a) x the drift field. The carpet
 * keeps at least uCarpetDensFloor of the rule wherever grass is allowed (a dry
 * patch turns straw-green instead of bald), fading only with the far term. */
bool bladeDensityKeep(Blade bl) {
  float density = clamp(mix(bl.atlasA.a, bl.atlasB.a, uKind) * uDensityScale, 0.0, 1.0);
  float field = mix(uFieldDens.x, uFieldDens.y, grassClump(bl.xz / uFieldScaleM));
  float floorOn = uCarpetDensFloor * (1.0 - smoothstep(2.0 * bladeR0M(), uFarM, bl.d));
  density *= mix(max(field, floorOn), field, bl.isTussock);
  bl.dens = density; // sward shade: the in-sward AO reads the draw the cull did
  return !(bl.k.z > density);
}

bool bladeGround(inout Blade bl) {
  bladeGroundSample(bl);
  if (bl.groundY < uMinY || bl.gN.y < uMinNy) return false;
  if (!bladeDensityKeep(bl)) return false;
  bl.macro = groundMacro(bl.xz);
  return true;
}
