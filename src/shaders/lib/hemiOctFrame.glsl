/* hemiOctFrame.glsl - shared hemi-oct frame math for impostor bake and runtime.
 * Contract: frames sit at grid vertices g/(N-1); atlas cell (gx,gy) is an ortho view from
 * frameDir(gx,gy) with basis frameBasis(f). `uGrid` must be declared by the caller.
 * Keep byte-identical to shaders/shared.glsl of the reference method and to hemiOct.ts.
 */
#define PI 3.14159265
float signNZ(float v){ return v >= 0.0 ? 1.0 : -1.0; }
vec2 hemiOctEncode(vec3 d){
  d.y = max(d.y, 0.0);
  d /= (abs(d.x) + d.y + abs(d.z) + 1e-8);
  return vec2(d.x + d.z, d.x - d.z) * 0.5 + 0.5;
}
vec3 hemiOctDecode(vec2 uv){
  vec2 o = uv * 2.0 - 1.0;
  vec2 p = vec2(o.x + o.y, o.x - o.y) * 0.5;
  return normalize(vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
}
vec3 frameDir(vec2 cell, float grid){ return hemiOctDecode(min(cell, grid - 1.0) / (grid - 1.0)); }
void frameBasis(vec3 f, out vec3 r, out vec3 u){
  vec3 up = abs(f.y) > 0.999 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  r = normalize(cross(up, f));
  u = cross(f, r);
}
vec2 atlasUV(vec2 cell, vec2 uv){ return (cell + clamp(uv, 0.0, 1.0)) / uGrid; }
