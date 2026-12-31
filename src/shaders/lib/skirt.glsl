/* lib/skirt.glsl - the ring at a stone, as the ground fragment reads it
 * (docs/G13_HABITAT.md 4 H4b).
 *
 * Purpose: a boulder's foot is darker, moister ground with a thicker sward on it
 * (docs/G13_HABITAT.md 4 H4). The ring is 0.5-1.5 m wide and the world's baked
 * field texture is METRES per texel, so it cannot carry that shape; this is the
 * small camera-following window that can, filled from the rock index by
 * render/scatter/rockSkirtMask.ts - the same window grass/bladeHeight.glsl reads
 * to stand the grass taller, and the same distance the flower bake multiplies.
 * One shape, three readers, no second opinion.
 *
 * Uniforms (plain, per-frame, NOT in the GroundTables buffer - the WebGPU ground
 * path does not read them yet, exactly as with lib/trail.glsl):
 *   uSkirtMask  R8 64x64 window, 0.5 m/texel = 32 m across. The default is a 1x1
 *               ZERO, so with no rock field armed nothing anywhere is darkened.
 *   uSkirtWin   (originX, originZ, sizeM): world metres, snapped to whole texels
 *               so the mask is static in world space and a sliding camera never
 *               makes the ring swim.
 *   uSkirtSoil  how far the ground darkens at full weight; 0 = off, which is
 *               every composition-less field including the shipped world.
 *
 * Invariants: outside the window the weight is exactly 0 (the mask is not read
 * there at all), so a camera nowhere near a rock pays one texture fetch; with the
 * stand-in mask and uSkirtSoil 0 the term is `col *= 1.0`, bit for bit.
 *
 * How to change safely: the ring's WIDTH and its falloff live in the composition
 * (`rockSkirt.ringMinM`/`ringMaxM`) and in world/habitat/skirt.ts, which fills
 * this window - do not put a distance or a falloff in this file, or the dark soil
 * and the thick flowers will stop being the same ring. */
uniform sampler2D uSkirtMask;
uniform vec3 uSkirtWin;
uniform float uSkirtSoil;
/* R2 (planner 00:16): the FOOT of the stone - the trodden ring inside the shelter
 * ring, carried in the mask's G channel by render/scatter/rockSkirtMask.ts.
 *   uSkirtDirt      how far that ring reads as dirt instead of meadow; 0 = off.
 *   uSkirtDirtTint  its colour: the ground's own brightness times this. */
uniform float uSkirtDirt;
uniform vec3 uSkirtDirtTint;

/** The skirt weight at a world XZ, 0..1, faded over the outer half of the window
 * so a re-anchor of the window cannot pop (the same edge fade grass uses). */
float skirtWeightAt(vec2 xz) {
  vec2 uv = (xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  return texture(uSkirtMask, clamp(uv, 0.0, 1.0)).r * inWin * edge;
}

/** The foot weight: the same window, the tighter ring. With no composition the
 * mask is a 1x1 zero, so this is exactly 0 and every foot term below is an
 * identity. */
float skirtFootAt(vec2 xz) {
  vec2 uv = (xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  return texture(uSkirtMask, clamp(uv, 0.0, 1.0)).g * inWin * edge;
}

/** The ground at a stone's foot: its own colour, drained of colour (the mean of
 * its channels, which is why the weights below are all 0.5) and pushed by
 * uSkirtDirtTint into the colour of the soil a boulder has been sitting on.
 * uSkirtDirt 0 leaves the pixel bit for bit as it was. */
vec3 skirtFootDirt(vec3 col, vec2 xz) {
  float w = uSkirtDirt * skirtFootAt(xz);
  vec3 soil = vec3(dot(col, vec3(0.5))) * uSkirtDirtTint;
  return mix(col, soil, w);
}
