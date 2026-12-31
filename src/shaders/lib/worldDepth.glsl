// worldDepth.glsl - the coarse whole-world water depth map (one R16F texel
// per 32 m across LOD_V1.worldSizeM), shared by the sea's depthSample and by
// lib/shore.glsl's misses past the camera-following shore window. Value =
// metres of water above the bed: positive offshore, negative on land (the
// same sign as lib/sea.glsl depthSample; shore height above sea = -depth).
uniform sampler2D uWorldDepthTex;
uniform float uWorldDepthExtent;

/** Metres of water at world xz from the coarse whole-world map. */
float worldDepthM(vec2 xz) {
  return texture2D(uWorldDepthTex, xz / uWorldDepthExtent + 0.5).r;
}
