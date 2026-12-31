/* lib/rockSkin.glsl - the close-up skin of a scanned stone: grain, relief and moss.
 * Purpose (user 12-31: "more hd texture", "facing sun then no moss, under tree or more shading
 * high quality moss"): a rock set's own maps hold 1-3 cm per texel, so near the eye two tiling
 * scans (0.8 mm per texel) are laid over it from three sides (no uv, so a bad unwrap cannot show).
 * Inputs: vRockP metres in the stone's frame, the geometric normal, the tree-cover map.
 *   uStoneTex / uMossTex: r = tone (mean 0.5), g = normal along +u, b = normal along +v (down).
 *   uStoneK: x,y = 1/metres of the fine and wide tile, z = grain strength, w = relief strength.
 *   uMossK: x = 1/metres of the tile, y = relief, z = mossy share of a stone in full shade, w = share of the shade rule
 *   uCanopy / uCanopyWin: tree cover 0..1; xy = window origin, z = 1/size, w = 1 once filled.
 * Invariants: every read is unconditional or behind a value the mips already flatten: far away the
 *   tone averages to 0.5 (factor 1) and the relief to flat, so there is no fade band and no pop.
 * How to change safely: numbers in config/rockSkin.ts; textures from tools/bake_rock_skin.py. */
uniform sampler2D uStoneTex;
uniform sampler2D uMossTex;
uniform sampler2D uCanopy;
uniform vec4 uCanopyWin;
uniform vec4 uStoneK;
uniform vec4 uMossK;
uniform vec3 uMossLo;
uniform vec3 uMossHi;

vec3 rockWeights(vec3 n) {
  vec3 a = n * n;
  a = a * a;
  a = a * a; // tight borders: a wide blend of two sides smears the grain
  return a / (a.x + a.y + a.z);
}
vec3 rockStone(vec3 p, vec3 w) {
  return texture2D(uStoneTex, p.zy).rgb * w.x + texture2D(uStoneTex, p.xz).rgb * w.y + texture2D(uStoneTex, p.xy).rgb * w.z;
}
vec3 rockMoss(vec3 p, vec3 w) {
  return texture2D(uMossTex, p.zy).rgb * w.x + texture2D(uMossTex, p.xz).rgb * w.y + texture2D(uMossTex, p.xy).rgb * w.z;
}
/** Bend a normal by two tangent tilts blended over the three sides. */
vec3 rockBend(vec3 n, vec3 w, vec2 a, vec2 b, float k) {
  vec2 t = (a + b) * k;
  return normalize(n + vec3(t.x * (w.y + w.z), t.y * (w.x + w.z), t.x * w.x + t.y * w.y));
}
/** 0..uMossK.z: the share of a stone's surface that is mossy here. North is -z (lib/horizon.glsl). */
float rockMossCover(vec2 xz, vec3 nGeo, float skyOpen) {
  vec2 uv = (xz - uCanopyWin.xy) * uCanopyWin.z;
  float trees = texture2D(uCanopy, uv).r * uCanopyWin.w;
  float away = max(-nGeo.z, 0.0) * 0.45 - max(nGeo.z, 0.0) * 0.35 * (1.0 - trees); // the noon sun's side: dry
  float shade = trees * 0.95 + (away + (1.0 - skyOpen) * 0.9) * uMossK.w;
  return smoothstep(0.1, 0.95, shade) * uMossK.z;
}
