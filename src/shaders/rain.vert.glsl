// rain.vert.glsl - one instanced streak per raindrop, recycled in the box.
// Uniforms (spaces): uBox vec3 half-extents in metres, WORLD offsets around
// cameraPosition (the box follows the eye, so rain never streams in);
// uFallMps terminal fall speed (m/s); uStreakLenM streak length in metres
// (fallMps x persistence); uWidthPx streak width in SCREEN pixels; uViewport
// vec2 drawing-buffer size in pixels; uTime seconds (shared U); uWindDir vec2
// unit XZ + uWindSpeed m/s (shared U, written by render/wind.ts); uRainAmount
// 0..1 (shared U, written by render/weather/rainSystem.ts); uSeaLevel m (shared U,
// render/water/waterSurface.ts) - the line a streak has to stop at.
// This pass needs no function from lib/rain.glsl, so it declares its own uniforms
// like every other pass and includes nothing.
// Attributes: position - unit quad, x across the streak 0..1, y along it 0..1;
// aSeed vec3 per instance in [0,1), from core/rng.ts (x,z lateral, y phase).
// Varyings: vFade 0..1 combined alpha (amount x edge/near fades); vViewDepth
// metres along -Z for the fog in the fragment stage.
// Model: each drop falls at a constant terminal speed and wraps through the box,
// so its position is a pure function of (aSeed, uTime) - no CPU update, no buffer
// traffic, and the whole system is one draw call. The streak is a camera-facing
// ribbon along the fall direction, which is the drop's own velocity, so it slants
// exactly as far as the wind blows it.
// Invariants: the width is resolved in PIXELS (world-per-pixel from the
// projection's own cot(fov/2) term), because a millimetre-wide streak at 40 m is
// 0.05 px and flickers; the box fades out at its edges so there is no visible wall
// where the rain ends.
// How to change safely: keep the wrap period equal to box height / fall speed, or
// drops will jump; if you add per-drop size, fold it into BOTH the width and the
// fade, or small drops alias.

uniform vec3 uBox;
uniform float uFallMps;
uniform float uStreakLenM;
uniform float uWidthPx;
uniform vec2 uViewport;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uRainAmount;
uniform float uSeaLevel;

attribute vec3 aSeed;

varying float vFade;
varying float vViewDepth;

void main() {
  float fall = max(uFallMps, 0.01);
  float boxH = 2.0 * uBox.y;
  // 0 at the box top, 1 at the bottom; aSeed.y offsets the phase per drop
  float prog = fract(aSeed.y + uTime * fall / boxH);
  // lateral box-local coordinates in -1..1
  vec2 lat = fract(aSeed.xz) * 2.0 - 1.0;
  float y = 1.0 - 2.0 * prog;
  // how far this drop has fallen since it entered the box, and the wind drift it
  // accumulated over that fall time: a drop that entered long ago is low AND far
  // downwind, which is what makes the sheet lean instead of shearing
  float fallen = prog * boxH;
  vec3 drift = vec3(uWindDir.x, 0.0, uWindDir.y) * (uWindSpeed * fallen / fall);
  vec3 drop =
    cameraPosition + vec3(lat.x * uBox.x, y * uBox.y, lat.y * uBox.z) + drift;
  // the streak lies along the velocity: straight down plus the horizontal wind
  vec3 dir = normalize(vec3(uWindDir.x * uWindSpeed, -fall, uWindDir.y * uWindSpeed));
  vec3 toCam = cameraPosition - drop;
  float dist = length(toCam);
  // ribbon axis, perpendicular to both the streak and the view ray; the epsilon
  // only guards the degenerate case of looking straight down the fall direction
  vec3 across = normalize(cross(dir, toCam) + vec3(1e-5, 1e-5, 1e-5));
  // world width of one screen pixel at this depth: the frame's world height at
  // distance d is 2d / cot(fov/2), and cot(fov/2) is projectionMatrix[1][1]
  float px = 2.0 * dist / max(projectionMatrix[1][1] * uViewport.y, 1e-3);
  vec3 pos =
    drop + dir * (position.y - 0.5) * uStreakLenM + across * (position.x - 0.5) * uWidthPx * px;
  vec4 mv = viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  vViewDepth = -mv.z;
  // fade the box edges (a hard cut reads as a wall of rain) and the drops within a
  // few metres of the eye, which would otherwise fill the frame with one streak
  float lateral = 1.0 - smoothstep(0.7, 1.0, max(abs(lat.x), abs(lat.y)));
  float vertical = 1.0 - smoothstep(0.75, 1.0, abs(y));
  float near = smoothstep(1.5, 6.0, dist);
  // a drop that has fallen past the sea line is under water, and the sea writes no
  // depth (it is a transparent Fresnel layer), so nothing else would hide it: fade
  // it over the last metre instead of drawing a streak on top of the surface
  float aboveWater = smoothstep(uSeaLevel - 0.2, uSeaLevel + 1.0, drop.y);
  vFade = lateral * vertical * near * aboveWater * clamp(uRainAmount, 0.0, 1.0);
}
