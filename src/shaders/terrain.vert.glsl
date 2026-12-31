/* terrain.vert.glsl - CDLOD node vertex displacement.
 * Spaces: position/aMorph are unit lattice coords [0,1]; world = metres.
 * Uniforms:
 *   uOrigin  vec2   world XZ of the node's west/north corner
 *   uSize    float  node edge, metres
 *   uMorph   float  0 = own grid, 1 = parent grid (geomorph)
 *   uSkirtH  float  skirt extrusion depth, metres (size * skirtFactor)
 *   uHeight  sampler2D RGBA32F 65x65: rgb = the three R2 CUT channels of the
 *            field at this node's vertex step (r = full, g = mid, b = low;
 *            workers/terrainJob.ts), a unused
 *   uHeightParent sampler2D RGBA32F: the same three cuts sampled on the PARENT
 *            lattice (vertex step x 2), bilinearly spread over this one
 *   uCamXZ   vec2 camera world XZ, metres, LIVE every frame: the cut blend input
 *   uCuts    vec4 the two blend bands (lib/cuts.glsl), from HEIGHT_V1
 *   uSeaLevel  float world Y of the sea plane, metres (shared U, waterSurface owns)
 *   uShoreLod vec2 (clamp the drawn height to the true one up to sea+this m, fade the
 *              rule out by sea+this m) - the R1d shore clamp below
 *   position   vec3  x,z = own lattice unit coords (y unused)
 *   aMorph     vec2  parent-lattice unit coords for this vertex
 *   aSkirt     float 1 for the extruded edge ring, else 0
 * Varyings: vWorld (world), vTex (texel uv), vViewZ (positive metres).
 * Texel-centre mapping: the lattice has GRID points on [0,1] (u(i) = i/64)
 * but the texture has GRID texels whose centres sit at (i+0.5)/65. Sampling
 * at u(i) directly would read half a texel off (about 0.5 m at a 64 m node,
 * and at the node border it clamps and repeats the edge texel), so the mesh
 * and the CPU height field would disagree by slope*0.5 m. vTex converts
 * lattice -> texel exactly; the fragment shader samples normals with it too.
 * Height is SAMPLED here (never re-derived): the CPU worker owns the height
 * function (AGENTS "single source of height"). Sampling at the morphed
 * position is what makes geomorphed vertices land exactly on the parent's
 * surface - do not bake heights into the geometry.
 * Cut blend, then geomorph (T0b / TERRAIN_GUIDE R2): each texture carries three
 * camera-independent height channels, `cutsBlend` (lib/cuts.glsl) cross-fades them
 * by the LIVE camera distance every frame, and uMorph then selects the surface the
 * coarser neighbour draws. Nothing is re-baked when the camera moves: a shared
 * lattice point has one world position, so it answers one height to every node
 * that draws it, and the terrain stops flashing on every 64 m cell the camera
 * crosses (the T0b bug). */
#include "lib/cuts.glsl"
#include "lib/grid.glsl"
uniform vec2 uOrigin;
uniform vec2 uCamXZ;
uniform float uSize;
uniform float uMorph;
uniform float uSkirtH;
uniform sampler2D uHeight;
uniform sampler2D uHeightParent;
uniform float uSeaLevel;
uniform vec2 uShoreLod; // (clamp up to sea+this m, fade out by sea+this m) - R1d
attribute vec2 aMorph;
attribute float aSkirt;
varying vec3 vWorld;
varying vec2 vTex;
varying float vViewZ;

void main() {
  vec2 g = mix(position.xz, aMorph, uMorph); // lattice coord in [0,1]
  vec2 tex = (g * (GRID_N - 1.0) + 0.5) / GRID_N; // texel centre of that point
  vec2 worldXZ = uOrigin + g * uSize;
  // three fixed cuts blended by the live distance, then the geomorph mix:
  // uMorph must land on what the coarser neighbour WILL draw, so the parent
  // texture is blended the same way before the mix (mixing first and blending the
  // cuts after would give the same result, but only because the weights are
  // per-point - keep the order of cuts.ts `blend3` in both stages).
  vec3 own = texture2D(uHeight, tex).rgb;
  float hOwn = cutsBlend(own, worldXZ, uCamXZ);
  float hPar = cutsBlend(texture2D(uHeightParent, tex).rgb, worldXZ, uCamXZ);
  float h = mix(hOwn, hPar, uMorph);
  /* shore clamp: near the coast the TRUE surface sits
   * within a few centimetres of the waterline over a wide flat plain, while the LOD
   * surface (the morphed, band-limited cut) is +0.1..0.3 m off it. A hard "only where
   * the true height is under the water" test misses those cells by centimetres, and
   * every one of them becomes a flat sand plate floating in the shallows - the squares
   * in shore_fly.png, confirmed by the false-colour debug (drawn height saturated red,
   * true height green at exactly the waterline). So the rule is a BAND: up to
   * `uShoreLod.x` above the waterline the drawn height may never exceed the TRUE height
   * of that very vertex (the r channel = cut 0 = the CPU walk surface), and the rule
   * fades out by `uShoreLod.y`, where the beach is high enough that an LOD error of a
   * few decimetres is invisible. Both bounds are pure functions of world position, so a
   * shared lattice point still answers one height to every node that draws it (the T0b
   * invariant), and `min` means the clamp can only ever lower the surface: a coarse
   * triangle whose vertices are all under the waterline stays under it at any spacing. */
  float shoreBand =
    1.0 - smoothstep(uSeaLevel + uShoreLod.x, uSeaLevel + uShoreLod.y, own.r);
  h = min(h, mix(h, own.r, shoreBand));
  vec3 world = vec3(worldXZ.x, h - aSkirt * uSkirtH, worldXZ.y);
  vTex = tex;
  // the palette bands on the true surface height, not the skirt-extruded y
  vWorld = vec3(world.x, h, world.z);
  vec4 view = viewMatrix * vec4(world, 1.0);
  vViewZ = -view.z;
  gl_Position = projectionMatrix * view;
}
