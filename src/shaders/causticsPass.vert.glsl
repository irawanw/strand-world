// causticsPass.vert.glsl - one cell of the 12 m cascade's slope field, landed where
// the refracted sun ray meets a slice depth (; port of ultra-water's
// src/water/Caustics.js VERT, MIT - see THIRD_PARTY_NOTICES.md).
// Purpose: the caustic pattern IS a Jacobian. A flat grid over the wave tile is pushed
// through the wave's refraction, and where rays bunch the landed triangles overlap, so
// the landed AREA per cell is the light concentration. This vertex does the landing;
// causticsPass.frag.glsl turns the area ratio into intensity. Drawn 3x (three slice
// depths) into two targets, additive, MSAA, with the mesh watertight by construction
// (every cell lands somewhere, so the total splatted energy is the tile area and the
// mean multiplier is 1.0 - the pattern multiplies the sun, it does not add to it).
// Inputs: `position` is a PlaneGeometry vertex in cell units (see the mesh span in
// render/water/caustics.ts); uSlope is cascade 2's slope texture (RGBA = dh/dx, dh/dz,
// dh/dx^2, dh/dz^2) tiled every uTileM metres; uSun points AT the sun.
// Outputs: gl_Position in the target's NDC (the target's texel grid IS the landing
// space, one texel per landed cell), vOld = the undisturbed position in the same space.
// Spaces: `t` is the tile uv (0..1 over one 12 m period, wrapped by RepeatWrapping),
// `d` the landing offset in CELLS, scaled by uMargin/uRes on the way out.
// Invariants: the offset is measured RELATIVE to flat water (`rf`) and then divided by
// the tile length, so the pattern is registered to the wave tile, not to the world; the
// clamp to +-uMargin is what keeps a steep facet at a low sun from throwing a cell to
// the far edge of the target (the ref's "widen the margin if it shows" knob).
// How to change safely: uCells must stay a power of two <= the slope texture's N (256)
// because uLod is log2(N/uCells); margin must cover the largest offset, which grows as
// the sun gets low (r.xz / -r.y blows up) - at sun elevations under ~15 deg the clamp
// starts to bite and the net goes blocky near the folds.
precision highp float;
in vec3 position;                 // PlaneGeometry vertex: cell coords - uCells / 2
uniform highp sampler2D uSlope;   // cascade 2 (dh/dx, dh/dz, ...)
uniform vec3 uSun;                // towards the sun
uniform float uDepth, uCells, uLod, uMargin, uRes, uTileM;
out vec2 vOld;

// cubic B-spline from 4 bilinear taps (GPU Gems 2, ch. 20). The landed intensity goes
// with the slope's derivative, which bilinear makes piecewise constant: every slope
// texel would land as its own bead along the caustic lines.
vec2 slopeBSpline(vec2 uv, float lod) {
  vec2 size = vec2(textureSize(uSlope, int(lod)));
  vec2 st = uv * size - 0.5, i = floor(st), f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / size, h1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uSlope, h0, lod).xy + g1.x * textureLod(uSlope, vec2(h1.x, h0.y), lod).xy)
       + g1.y * (g0.x * textureLod(uSlope, vec2(h0.x, h1.y), lod).xy + g1.x * textureLod(uSlope, h1, lod).xy);
}

void main() {
  vec2 t = (position.xy + 0.5 * uCells + 0.5) / uCells;   // tile uv, at a texel centre of mip uLod
  vec2 s = slopeBSpline(t, uLod);
  vec3 r = refract(-uSun, normalize(vec3(-s.x, 1.0, -s.y)), 0.751879699);   // 1/1.33
  vec3 rf = refract(-uSun, vec3(0.0, 1.0, 0.0), 0.751879699);
  vec2 d = (r.xz / max(-r.y, 0.05) - rf.xz / -rf.y) * (uDepth / uTileM);
  // offsets past the margin (steep facets at a low sun) are clamped rather than thrown
  // across the target: widen the margin in caustics.ts if the net goes blocky there
  d = clamp(d, -uMargin, uMargin);
  vOld = t * uRes;
  gl_Position = vec4((t + d) * 2.0 - 1.0, 0.0, 1.0);
}
