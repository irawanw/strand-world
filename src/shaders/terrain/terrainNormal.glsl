/* terrain/terrainNormal.glsl - the terrain's shading normal and landform normal.
 *
 * Each node has three normal grids (one per LOD cut, RGBA16 65x65, written by
 * workers/terrainJob.ts): xy = nx,nz at the node's own step, zw = the same cut
 * at the PARENT step. Per pixel: own -> parent by the morph weight (evaluated
 * at the surface point, so both sides of a node border agree), the rim texel
 * pulled onto zw where the neighbour is coarser (uEdgeBlend +1) or pinned to
 * own where it is finer (-1), then the cut blend by the live camera distance
 * (lib/cuts.glsl), so the shade follows the height the vertex stage drew.
 * The LANDFORM normal is the LOW cut alone (160 m band-limited): the material
 * rules threshold on it, so a 3 m dip cannot move a material boundary.
 * How to change safely: GRID_N comes from lib/grid.glsl (included at the top
 *   of terrain.frag.glsl); it mirrors quadtree.GRID / terrainSystem.GRID_N.
 *   A corner texel lies on two edges; where -1 meets +1 it cancels to the morph
 *   ramp (the least-bad choice, one texel per junction; seamCheck.ts skips it). */

vec3 unpackNormal(vec2 xz) {
  return vec3(xz.x, sqrt(max(0.0, 1.0 - dot(xz, xz))), xz.y);
}

/** Own -> parent weight at this pixel: the morph ramp, overridden on the rim. */
float terrainParentWeight() {
  vec2 lat = vTex * GRID_N - 0.5; // lattice index in [0, GRID_N-1]
  vec2 far = vec2(GRID_N - 1.0) - lat;
  float w = clamp((length(vWorld.xz - uMorphCam) - uMorphSplit) / uMorphSplit, 0.0, 1.0);
  vec4 sel = vec4(
    lat.x < 0.5 ? 1.0 : 0.0,
    far.x < 0.5 ? 1.0 : 0.0,
    lat.y < 0.5 ? 1.0 : 0.0,
    far.y < 0.5 ? 1.0 : 0.0
  );
  float eb = clamp(dot(uEdgeBlend, sel), -1.0, 1.0);
  return eb > 0.0 ? mix(w, 1.0, eb) : mix(w, 0.0, -eb);
}

/** n = cut-blended shading normal, nLand = LOW-cut landform normal,
 * parentW = own -> parent weight (debug view 40), nLow = raw LOW grid (48/49). */
void terrainNormals(out vec3 n, out vec3 nLand, out float parentW, out vec4 nLow) {
  vec4 nFull = texture2D(uNormalFull, vTex);
  vec4 nMid = texture2D(uNormalMid, vTex);
  nLow = texture2D(uNormalLow, vTex);
  float w = terrainParentWeight();
  parentW = w;
  n = cutsBlendN(
    mix(unpackNormal(nFull.xy), unpackNormal(nFull.zw), w),
    mix(unpackNormal(nMid.xy), unpackNormal(nMid.zw), w),
    mix(unpackNormal(nLow.xy), unpackNormal(nLow.zw), w),
    vWorld.xz,
    uMorphCam
  );
  nLand = mix(unpackNormal(nLow.xy), unpackNormal(nLow.zw), w);
  nLand /= max(length(nLand), 1e-5);
}
