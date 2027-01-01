#version 300 es
// flight.frag.glsl - the Earth from above for the flight between places (ui/globe/flight.worker.ts).
// A ray per pixel against a unit ball; the whole-Earth picture, then sharper squares of ground where they are ready.
precision highp float;
uniform vec2 uSize;
uniform vec3 uEye;    // camera, earth radii
uniform vec3 uEast, uNorth, uDown;
uniform float uH;     // height, earth radii
uniform float uT;
uniform sampler2D uEarth, uNear0, uNear1, uNear2, uNear3;
uniform vec4 uRect[4]; // mercator corner x, y, side; how far it has faded in
out vec4 oColor;
const float PI = 3.14159265;

float hash(vec2 p) { // no sine: every graphics card gives the same
  vec3 a = fract(p.xyx * 0.1031);
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { // each octave turned, so the lattice never lines up
  const mat2 R = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 6; k++) { s += a * noise(p); p = R * p + 17.3; a *= 0.5; }
  return s;
}

vec3 over(vec3 c, sampler2D t, vec4 r, vec2 m) {
  vec2 uv = (m - r.xy) / r.z;
  vec2 gx = dFdx(uv), gy = dFdy(uv), e = min(uv, 1.0 - uv);
  float k = smoothstep(0.0, 0.14, min(e.x, e.y)) * r.w;
  vec3 s = textureGrad(t, clamp(uv, 0.0, 1.0), gx, gy).rgb;
  return mix(c, s, k);
}

void main() {
  vec2 q = (gl_FragCoord.xy * 2.0 - uSize) / uSize.y;
  vec3 d = normalize(uDown + 0.364 * (q.x * uEast + q.y * uNorth)); // 40 degrees of view
  float b = dot(uEye, d), c = uH * (2.0 + uH), disc = b * b - c;    // |eye|^2 - 1 without losing digits
  vec3 col = vec3(0.012, 0.018, 0.035);
  if (disc > 0.0 && b < 0.0) {
    vec3 p = uEye + d * (c / (-b + sqrt(disc)));
    vec3 n = normalize(p);
    float lat = asin(clamp(n.z, -1.0, 1.0)), lon = atan(n.y, n.x);
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI), gx = dFdx(uv), gy = dFdy(uv);
    gx.x -= round(gx.x); gy.x -= round(gy.x);
    col = textureGrad(uEarth, uv, gx, gy).rgb;
    vec2 m = vec2(uv.x, 0.5 - atanh(clamp(n.z, -0.9999, 0.9999)) / (2.0 * PI));
    col = over(col, uNear0, uRect[0], m);
    col = over(col, uNear1, uRect[1], m);
    col = over(col, uNear2, uRect[2], m);
    col = over(col, uNear3, uRect[3], m);
    float face = clamp(-dot(n, d), 0.0, 1.0);
    col = mix(col * (0.62 + 0.45 * face), vec3(0.45, 0.66, 0.92), 0.75 * pow(1.0 - face, 3.0));
    col = mix(col, vec3(0.55, 0.68, 0.84), 0.10);
  } else {
    float miss = length(cross(uEye, d)) - 1.0;
    col += step(0.9985, hash(floor(gl_FragCoord.xy / 2.0))) * 0.7;
    if (b < 0.0) col += vec3(0.25, 0.5, 0.95) * exp(-max(0.0, miss) / 0.022) * 0.9;
  }
  // the last kilometres go through cloud: the game's own sky takes over inside it
  float veil = 1.0 - smoothstep(0.0021, 0.0085, uH);
  float puff = fbm(q * (1.4 + 130.0 * uH) + vec2(uT * 0.08, uT * 0.03));
  col = mix(col, vec3(0.80, 0.85, 0.90) * (0.86 + 0.24 * puff), clamp(veil * (0.55 + 1.3 * puff) + veil * veil * veil, 0.0, 1.0));
  oColor = vec4(col, 1.0);
}
