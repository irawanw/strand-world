// windPose.frag.glsl - OAK4 Step C2: one fragment = one axis in one phase copy.
// Purpose: walk each branch axis from the root to itself ONCE per frame (Pivot Painter,
// GPU Gems 3 ch.16) and write its rigid tree-space pose as a quaternion + translation.
// Every vertex of every kind with an axis table then pays only 2 texel fetches + 1 rotate,
// whatever its depth in the hierarchy - the hierarchy cost is moved off the vertex path.
// Inputs: gl_FragCoord - x = axis id, y = phase copy K. uRest - RGBA32F, 3 texels per axis:
//   t0=(pivot.xyz, parentAxis), t1=(dir.xyz, lengthM), t2=(radius, level, attachS, hash01).
//   uCount - valid axes; uTime/uSpeed/uGust/uWindDir - the game's wind field; uGain/uFreq -
//   per-level (0..3) bend amplitude (rad at 10 m/s) and frequency (Hz).
// Outputs: oQ = the composed rotation, oT = the composed translation (xyz), MRT count 2.
// Invariants: the root axis parents to ITSELF (windAxes.ts) so the walk terminates; the rest
// table is finite; no randomness - all variation comes from axis hash and smooth waves.
// How to change safely: the t0/t1/t2 layout is the CPU<->GPU contract with windAxes.ts and
// the fetch layout in windPose.ts; change all in one commit. Gains/freqs are catalog data.
precision highp float;
precision highp sampler2D;

uniform highp sampler2D uRest;
uniform int uCount, uRowsPerCopy;
uniform int uWhich; // 0 = write quaternion, 1 = write translation
uniform float uTime, uSpeed, uGust;
uniform vec2 uWindDir;
uniform vec4 uGain, uFreq;

out vec4 oColor;

// Rest table: 256 axes per row, 3 texels each (768 px wide), rows stacked.
vec4 R(int a, int k) {
  int idx = a * 3 + k;
  return texelFetch(uRest, ivec2(idx % 768, idx / 768), 0);
}
vec4 SmoothCurve(vec4 x) { return x * x * (3.0 - 2.0 * x); }
vec4 TriangleWave(vec4 x) { return abs(fract(x + 0.5) * 2.0 - 1.0); }
vec4 SmoothTriangleWave(vec4 x) { return SmoothCurve(TriangleWave(x)); }
vec4 qAxis(vec3 ax, float ang) { return vec4(ax * sin(0.5 * ang), cos(0.5 * ang)); }
vec4 qMul(vec4 a, vec4 b) {
  return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}
vec3 qRot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void main() {
  int a = int(gl_FragCoord.x) + (int(gl_FragCoord.y) % uRowsPerCopy) * 256;
  int copy = int(gl_FragCoord.y) / uRowsPerCopy;
  if (a >= uCount) { oColor = uWhich == 0 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(0.0); return; }

  int chain[8]; int n = 0; int c = a;
  for (int i = 0; i < 8; i++) {
    chain[n++] = c;
    int p = int(R(c, 0).w + 0.5);
    if (p == c || p < 0) break; // root parents to itself (windAxes.ts)
    c = p;
  }

  vec3 W3 = normalize(vec3(uWindDir.x, 0.0, uWindDir.y));
  float s2 = uSpeed * uSpeed / 100.0; // drag ~ speed^2, 1.0 at 10 m/s
  vec4 q = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 t = vec3(0.0);
  for (int i = n - 1; i >= 0; i--) { // root first: each axis inherits its parent's motion
    int b = chain[i];
    vec4 r0 = R(b, 0), r1 = R(b, 1), r2 = R(b, 2);
    int lvl = min(int(r2.y + 0.5), 3);
    float stiff = pow(clamp(0.02 / max(r2.x, 1e-3), 0.05, 1.0), 1.5); // thin bends more
    float ph = r2.w * 6.2831853 + float(copy) * 1.7;
    vec4 w = SmoothTriangleWave(vec4(
      uTime * uFreq[lvl] + ph, uTime * uFreq[lvl] * 0.37 + ph * 1.3,
      uTime * uFreq[lvl] * 2.31 + ph, uTime * 0.193 + ph * 0.5)) * 2.0 - 1.0;
    float gust = 0.6 + 0.4 * w.w * uGust;
    float ang = uGain[lvl] * s2 * stiff * (0.55 + 0.30 * w.x + 0.15 * w.y) * gust;
    vec3 dir = qRot(q, r1.xyz);
    vec3 ax = cross(dir, W3);
    ax = length(ax) > 1e-4 ? normalize(ax) : vec3(1.0, 0.0, 0.0);
    vec4 qb = qMul(qAxis(ax, ang), qAxis(dir, 0.15 * ang * w.z)); // lean + small twist
    vec3 piv = qRot(q, r0.xyz) + t;
    q = qMul(qb, q);
    t = qRot(qb, t - piv) + piv;
  }
  oColor = uWhich == 0 ? q : vec4(t, 0.0);
}
