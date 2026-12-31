// trailBay.glsl - how far the path's border sits out on ONE bank, at one along-distance.
//
// Twin of `world/habitat/trailBay.ts`, which the CPU sward kill and the forb gate answer
// from (planner 13:32, F3f). Before this the border was GPU-only: the kill followed the
// smooth half width, so wherever the drawn border left that corridor the strip painted
// dirt onto standing grass - the green wedge inside the path the user keeps rejecting.
// One formula, two languages, the same config numbers; `trailBay.test.ts` pins the
// agreement at 100 sample points against a transcription of THIS file.
//
// The old term was `bayM * trailWave1(along / wavelength)`: one lattice scale at one
// amplitude, so the scallop arrived at an even spacing down the path and both banks read
// the same value - the copy-paste pattern the user saw at the c1 3x crop. Here the two
// octaves' lattice scales are incommensurate (they share no period) and a slower noise
// decides how far each stretch may wander, so some stretches run straight and others bay
// out. `side` shifts the lattice, which makes the two banks separate noise.
//
// Invariants: output in -1..1; the AXIS never moves - the caller adds this to the RADIUS
// of the bank the point is on, so bank independence cannot drag the centre line out of
// the corridor the shape describes, which is what made wedges before.
// F3g (planner 13:51): the INWARD half is scaled by uTrailBayNarrowK, because a
// symmetric bay pinches the path as much as it widens the sward side.
// How to change safely: edit this file, trailBay.ts and the test in one commit.
uniform vec4 uTrailStyle5; // (bank seed m, octave-2 ratio, amp-scale m, amp floor share)
uniform float uTrailBayNarrowK; // F3g: the share of the INWARD wander the border keeps

float trailBay1(float alongM, float side, float bayM, float wavelengthM) {
  float a = (alongM + side * uTrailStyle5.x) / max(wavelengthM, 1.0e-3);
  float n = trailWave1(a) + 0.5 * trailWave1(a * uTrailStyle5.y);
  float amp = uTrailStyle5.w + (1.0 - uTrailStyle5.w)
            * (0.5 + 0.5 * trailWave1(alongM / max(uTrailStyle5.z, 1.0e-3)));
  return bayM * n * amp * 0.5;
}
