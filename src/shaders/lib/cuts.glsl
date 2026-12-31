/* cuts.glsl - the LOD cut blend, GLSL twin of src/world/height/cuts.ts.
 * Spaces: world metres.
 * Uniforms (all in uCuts, filled from config/terrain.HEIGHT_V1):
 *   uCuts.xy  fullToMidNearM, fullToMidFarM   (metres of camera distance)
 *   uCuts.zw  midToLowNearM,  midToLowFarM
 * Inputs: h = the node's three baked cut channels (r full, g mid, b low), the
 * vertex's world XZ and the camera's world XZ.
 * Output: the height to draw, metres above sea level.
 * Invariants (R1/R2): the channels are pure functions of world position, so this
 * is the ONLY place a moving camera can change the drawn surface, and it changes
 * it continuously - nothing is re-baked and a shared lattice point answers one
 * value to every node that draws it. Identical smoothsteps to the TS twin: if one
 * changes, change the other and bump WORLD_VERSION (heightProbe.ts compares the
 * drawn mesh against the CPU blend).
 * How to change safely: keep it branch-free and per-vertex; never move this into
 * the fragment shader (the silhouette is the artifact being fixed). */
#ifndef CUTS_UNIFORMS
#define CUTS_UNIFORMS
uniform vec4 uCuts; // x near1, y far1, z near2, w far2 (metres)
#endif

/** 1 at `near`, 0 at `far`. */
float cutFade(float d, float near, float far) {
  return 1.0 - smoothstep(near, far, d);
}

/** The drawn height from the three channels at world XZ, given the camera XZ.
 * The nesting is TERRAIN_GUIDE R2's, and `blend3` in cuts.ts is the same
 * expression: the OUTER mix is mid->low, the INNER one full->mid. (The other
 * nesting is algebraically different wherever both weights sit between 0 and 1,
 * and then heightProbe.ts would stop describing what the GPU drew.) */
float cutsBlend(vec3 h, vec2 worldXZ, vec2 camXZ) {
  float d = distance(worldXZ, camXZ);
  return mix(
    h.z,
    mix(h.y, h.x, cutFade(d, uCuts.x, uCuts.y)),
    cutFade(d, uCuts.z, uCuts.w)
  );
}

/** The same blend for the three baked normals (unit, up-facing), renormalised:
 * a mix of two unit vectors is shorter than 1 in between, which would shade the
 * blend band dark. Same weights as `cutsBlend`, so the shading follows the height
 * it belongs to instead of banding against it. */
vec3 cutsBlendN(vec3 nFull, vec3 nMid, vec3 nLow, vec2 worldXZ, vec2 camXZ) {
  float d = distance(worldXZ, camXZ);
  return normalize(
    mix(
      nLow,
      mix(nMid, nFull, cutFade(d, uCuts.x, uCuts.y)),
      cutFade(d, uCuts.z, uCuts.w)
    )
  );
}
