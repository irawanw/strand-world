// hextile.glsl - Mikkelsen hex-tiling: kill the visible tile repeat.
// Port of `hextile-demo/hextiling.h` from github.com/mmikk/hextile-demo
// @43c3ed7e18e1 (MIT, (c) Mikk Mikson; see THIRD_PARTY_NOTICES.md), HLSL -> GLSL
// ES 1.0. Technique: "Practical Real-Time Hex-Tiling", Mikk Mikson, JCGT 2022.
//
// Purpose: one texture repeated on a square grid is the "golf-course carpet" the
// review's zoom check rejected. A hex/triangle grid gives every point a blend of
// THREE copies of the tile, each rotated and offset by a hash of its cell, so no
// copy of the tile ever meets a neighbour edge-on and the eye cannot lock onto the
// lattice. The blend weight is `w^7` (the paper's g_exp) times a luminance term,
// which makes the crossing sharp - a soft blend reads as a watermark instead.
//
// Inputs: `st`, in FRAME units - see hexUvScale: one hex cell is `cellTiles`
// texture tiles across, and the caller converts frame units back to texture-tile
// units with that factor. Uniform:
//   uHexA  vec3 (rotStrength 0..1, cellTiles, weightExp)
// Outputs: `w` the three blend weights (sum 1) and `s1..s3` the three sampled uvs,
// with `r1..r3` the rotation each uv went through - a tangent normal sampled at si
// must be rotated by ri to stay aligned with its own surface.
//
// Ported differences from the original, all deliberate:
//  - no `ddx/ddy`/SampleGrad. The original passes explicit gradients because the
//    per-cell rotation makes the automatic mip derivative jump at a cell border.
//    WebGL1-style GLSL has no textureGrad, and every rotation here is orthonormal,
//    so the GRADIENT MAGNITUDE - what picks the mip level - is unchanged; only its
//    direction rotates, which costs at most a level pop inside the narrow w^7
//    crossing. Checked in the gate crops (npm run shots, ground_close_*).
//  - no ProduceHexWeights: that maps the weights back to a stable texture index,
//    which only matters when the three copies are DIFFERENT textures. Here they are
//    three views of one layer, so the weights are used as they come.
//  - no Gain3 (the original's r != 0.5 branch): the contrast knob we actually tune
//    is weightExp.
//  - int2 -> vec2 (GLSL ES 1.0 has no integer vectors); the values stay integral.
//
// How to change safely: hexFrame is pure; the caller owns the uv scale. Raising
// cellTiles makes the rotation pattern coarser (fewer, larger "reshuffles" of the
// tile) and cheaper to notice as a pattern if it goes past ~6 tiles.

uniform vec3 uHexA; // rotStrength, cellTiles, weightExp

#include "lib/hash.glsl"

const float HEX_SQRT3 = 1.7320508075688772;
const float HEX_PI = 3.141592653589793;

/* the sin-hash that lived here is the root of the vista facets (see lib/hash.glsl).
 * Same [0,1)^2 contract, integer mix instead of `sin`, so large cells cannot collapse. */
vec2 hexHash(vec2 p) {
  return hash22(p);
}

// The triangle grid: which three cell vertices own `st`, and how close we are to
// each (w1..w3 are barycentric in the triangle, so they sum to 1).
void hexGrid(vec2 st, out vec3 w, out vec2 v1, out vec2 v2, out vec2 v3) {
  st *= 2.0 * HEX_SQRT3;
  vec2 sk = vec2(st.x - 0.5773502691896257 * st.y, 1.1547005383792515 * st.y);
  vec2 base = floor(sk);
  vec3 t = vec3(fract(sk), 0.0);
  t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z);
  float s2 = 2.0 * s - 1.0;
  w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  v1 = base + vec2(s, s);
  v2 = base + vec2(s, 1.0 - s);
  v3 = base + vec2(1.0 - s, s);
}

// The vertex's own uv, i.e. the inverse skew of hexGrid. Hex centres sit 1/(2*sqrt3)
// apart in these units, which is why a caller that wants a cell N tiles wide has to
// scale `st` by hexUvScale(N) - the reference shader cannot, because there `st` is
// both the lattice coordinate and the sampled uv, so its cell size is tied to the
// tile size (0.29 tiles).
vec2 hexCen(vec2 v) {
  return vec2(v.x + 0.5 * v.y, v.y / 1.1547005383792515) / (2.0 * HEX_SQRT3);
}

// Frame units per texture tile for a cell `cellTiles` tiles wide: multiply a uv in
// texture-tile units by 1/this to get `st`, and hexFrame's outputs by this to get
// back. Rotation is orthonormal, so scaling after rotating is exact.
float hexUvScale(float cellTiles) {
  return 2.0 * HEX_SQRT3 * max(cellTiles, 0.25);
}

// A stable pseudo-rotation per cell. `strength` scales it: 1 is a full random
// angle, 0 turns the whole effect off (and the frame degrades to a plain sample).
mat2 hexRot(vec2 idx, float strength) {
  float angle = mod(abs(idx.x * idx.y) + abs(idx.x + idx.y) + HEX_PI, 2.0 * HEX_PI);
  if (angle > HEX_PI) angle -= HEX_PI;
  angle *= strength;
  float cs = cos(angle);
  float si = sin(angle);
  return mat2(cs, si, -si, cs);
}

// hexFrame plus the three vertex (cell) ids, for callers that pick something per cell
// beyond the rotation and offset - ground.glsl picks one of a material's scans.
void hexFrameIds(
    vec2 st, out vec3 w, out vec2 s1, out vec2 s2, out vec2 s3,
    out mat2 r1, out mat2 r2, out mat2 r3, out vec2 v1, out vec2 v2, out vec2 v3) {
  hexGrid(st, w, v1, v2, v3);
  r1 = hexRot(v1, uHexA.x);
  r2 = hexRot(v2, uHexA.x);
  r3 = hexRot(v3, uHexA.x);
  vec2 c1 = hexCen(v1);
  vec2 c2 = hexCen(v2);
  vec2 c3 = hexCen(v3);
  s1 = r1 * (st - c1) + c1 + hexHash(v1);
  s2 = r2 * (st - c2) + c2 + hexHash(v2);
  s3 = r3 * (st - c3) + c3 + hexHash(v3);
}

// The frame at one point: the three blend weights, the three sampled uvs (FRAME
// units - the caller scales them) and the rotation each uv went through.
void hexFrame(
    vec2 st, out vec3 w, out vec2 s1, out vec2 s2, out vec2 s3,
    out mat2 r1, out mat2 r2, out mat2 r3) {
  vec2 v1, v2, v3;
  hexFrameIds(st, w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
}
