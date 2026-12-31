// sea.glsl - the shared sea-surface math, vendored from ultra-water (MIT):
// src/water/OceanSurface.js at the pin in THIRD_PARTY_NOTICES.md - `cascadeDamp`
// verbatim, and `waterDisplacement` with the two shore terms removed (see below).
//
// Uniforms: uDisp0..2 - the cascade displacement textures, RGBA = (dx, dy, dz, foam),
//   sampled at world XZ / uLength (the sim tiles each cascade at its own length).
//   The capillary cascade is slopes-only by construction, so there is no uDisp3.
//   uLength - tile length per cascade, metres (longest first). water.frag declares
//   its own `uLength` today; when folds the fragment half of OceanSurface.js in,
//   DELETE that line, because a chunk is included at most once and a duplicate
//   uniform is a compile error.
//   uWaveDamp - (x: depth in metres where the long swell exists at full strength,
//   y: chop strength left in the shallows), from WATER_V1.waveDamp.
//   uDepthTex - R16F metres of water over the bed (negative = land), uDepthCentre -
//   world XZ of the window centre, uDepthExtent - its edge length in metres. Baked by
//   world/depth/depthField.ts in workers/depthJob.ts, uploaded by
//   render/water/depthMap.ts.
// Spaces: world metres, +Y up. `y` here is the wave height ABOVE THE MEAN SEA LINE;
//   the caller adds uSeaLevel, so the sea-level invariant stays in one place.
// Invariants: the lod is derived from the LOCAL vertex spacing and never from a
//   fixed mip - that is the anti-swimming rule (a vertex may only move by what the
//   mesh can resolve, so a 300 m swell cannot lift the water 2 m at the shoreline
//   where the triangles are 40 m wide). Inside the fine window the depth is the
//   camera-following bake (8 m/texel); past its edge the WHOLE-WORLD map takes over
//   (about 31 m/texel, baked once at boot), cross-faded over the outer 8 % of the
//   window. "outside the window counts as DEEP" was white fringe
//   (11-01): a coast 1-3 km out sits past the fine data, so a 600 m swell arrived there
//   at full amplitude and lit up as a specular line along the far shoreline.
// Deferred on purpose: the reference also adds `impactWaves(...)` here
//   (Cauchy-Poisson splash rings when the player hits the water, P7). The shore
//   trains are deliberately NOT in this chunk - they live in lib/shore.glsl, because
//   terrain.frag has to read the same phase for the swash; water.vert adds their
//   displacement on top of `waterDisplacement`.
// How to change safely: `cascadeDamp` is the reference's numbers; the CPU twin in
//   world/depth/depthField.ts is pinned equal by world/depth/depthField.test.ts, so
//   change both or neither.

#define N_TEX 256.0 // the cascade texture edge: what one lod step means in metres
// The frame-1 placeholder depth and the off-world value: open ocean, metres.
// Same number as world/depth/depthField.ts DEEP_M (the CPU twin's outside rule).
const float DEEP_M = 40.0;

uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDisp2;
uniform vec4 uLength;
uniform vec2 uWaveDamp;
uniform sampler2D uDepthTex;
uniform vec2 uDepthCentre;
uniform float uDepthExtent;
// uWorldDepthTex / uWorldDepthExtent (metres of water, whole world) come from
// lib/worldDepth.glsl, shared with shore.glsl's outside-window miss height.
#include "lib/worldDepth.glsl"

// Metres of water over the bed at world xz. The fine window is a square that follows
// the camera, so its uv is an affine map of world XZ; beyond it the coarse whole-world
// map answers (it is centred on the world origin and never moves). Both are
// LINEAR + ClampToEdge, and they are baked from the SAME height field, so the fade band
// is a resolution change, not a value change.
float depthSample(vec2 xz) {
  vec2 uv = (xz - uDepthCentre) / uDepthExtent + 0.5;
  float coarse = texture2D(uWorldDepthTex, xz / uWorldDepthExtent + 0.5).r;
  float w = smoothstep(0.5, 0.42, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  float d = mix(coarse, texture2D(uDepthTex, uv).r, w);
  // past the MESHED world square there is no bed, and both
  // lattices are ClampToEdge - the last column/row of texels (a DEM shoulder) then
  // repeats forever, cascadeDamp reads "land", and the sea is drawn dead-flat over
  // the void: the hill_ocean "lens" (a calm ellipse with a hard glint whose rim
  // slides with the camera, because the fine window follows it). Past the edge the
  // sea is open ocean, the same value the frame-1 placeholder texel carries.
  float offWorld = max(abs(xz.x), abs(xz.y)) - 0.5 * uWorldDepthExtent;
  return mix(d, DEEP_M, smoothstep(0.0, 300.0, offWorld));
}

// FFT cascade weights by water depth (OceanSurface.js): long swell is replaced by
// shore waves in the shallows, chop survives almost to the beach. On land (depth <
// -0.4 m) all three are 0, which is what keeps the surface flat across the sand.
vec3 cascadeDamp(float depth) {
  float swell = smoothstep(2.0, uWaveDamp.x, depth);
  float chop =
      smoothstep(-0.4, 2.0, depth) * mix(uWaveDamp.y, 1.0, smoothstep(0.0, 10.0, depth));
  // a WET pixel (depth > 0) never loses every bit of chop - the reference's
  // exact zero is what turns any mis-baked pocket into a dead mirror; the shallows
  // keep a quarter chop. Land (depth < 0) stays exactly zero (no swimming).
  chop = max(chop, 0.25 * step(0.0, depth));
  return vec3(swell, chop, chop);
}

// Full surface displacement at an undisplaced xz; `lod` is one float per cascade
// (0 = finest), and the texture's own mip chain is the band-limit.
vec3 waterDisplacement(vec2 xz, vec3 lod) {
  vec3 damp = cascadeDamp(depthSample(xz));
  return textureLod(uDisp0, xz / uLength.x, max(lod.x, 0.0)).xyz * damp.x +
         textureLod(uDisp1, xz / uLength.y, max(lod.y, 0.0)).xyz * damp.y +
         textureLod(uDisp2, xz / uLength.z, max(lod.z, 0.0)).xyz * damp.z;
}
