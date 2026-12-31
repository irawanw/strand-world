#ifndef STRAND_BLADE_SKY_AO_GLSL
#define STRAND_BLADE_SKY_AO_GLSL
/* grass/bladeSkyAo.glsl - CP1.9s (ADOPT_PETALWAKE section C): how much of the sky a
 * blade's ROOT sees. The eight skyline tangents of the CP1.8 bake say how much of the
 * sky dome a hollow or the foot of a slope loses, and a sward is lit mostly by that
 * dome - so the term is worth having. It is a texture pair, so it is fetched ONCE PER
 * BLADE in grass.vert, the way CP1.6 carries the root's shadow, and never per fragment.
 * Outputs: `vSkyAo`, a multiplier for the blade's hemisphere ambient ONLY.
 * Invariants: exactly 1.0 in live mode, under ?rk=HORIZON, and before the bake runs
 * (uHorizon.w = 0), so the frame is the pre-CP1.9s frame; the key, the transmission lobe
 * and the sheen never see it. The guard here, the write in grass.vert.glsl and the use
 * in grass/bladeFragLight.glsl stay in step. The declaration is deliberately UNGUARDED
 * (so the two stages cannot drift apart across a kill): under a kill or before the bake
 * the writer returns the constant 1.0, the compiler drops the dead varying, and the
 * live program is the pre-CP1.9s program. */
varying float vSkyAo;
#endif
