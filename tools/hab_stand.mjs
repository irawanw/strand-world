/* hab_stand.mjs - a cam that STANDS ON THE GROUND and looks along a line (R3).
 *
 * Purpose: the review cams for the worn path need an eye at walking height IN THE
 * MIDDLE of the strip, aimed along it, and the ground under the eye has to be the
 * height the renderer will draw - a guessed Y puts the lens inside the sward or
 * floating over it. `tools/hab_cam.mjs` cannot do this: it solves a cam that
 * CENTRES A STONE, so it refuses any point with no rock under it.
 * Inputs: --at x,z (where the feet are) --look x,z (where the lens points),
 *   --seed (7), --eye 1.7 (m above the ground), --look-m 4 (how far ahead the
 *   lens drops onto the path, which sets the pitch), --hour 8.40.
 * Outputs: one line, the `x,z,y,yaw,pitch,hour` cam string golden.mjs takes, plus
 *   the measured ground heights, so the sheet caption can quote them.
 * Invariant: the yaw is atan2(camX - tX, camZ - tZ), the same convention
 *   hab_cam.mjs uses, so the target lands dead centre; the DEM field is the one
 *   and only height source (tools/demField.mjs).
 * How to change safely: nothing to tune here - the numbers are the cam you asked
 *   for, and they go into tools/golden_cams_*.json. */
import { loadField } from './demField.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : d;
};
const at = arg('at', '').split(',').map(Number);
const look = arg('look', '').split(',').map(Number);
if (at.length !== 2 || look.length !== 2 || at.some(Number.isNaN) || look.some(Number.isNaN)) {
  console.error('usage: node tools/hab_stand.mjs --at x,z --look x,z [--seed 7] [--eye 1.7] [--look-m 4] [--hour 8.4]');
  process.exit(1);
}
const seed = Number(arg('seed', '7'));
const eyeM = Number(arg('eye', '1.7'));
const lookM = Number(arg('look-m', '4'));
const hour = Number(arg('hour', '8.40'));

const { field } = await loadField(seed);
const gy = field.heightAt(at[0], at[1]);
const ty = field.heightAt(look[0], look[1]);
const eye = gy + eyeM;
const yaw = Math.atan2(at[0] - look[0], at[1] - look[1]);
/* the lens drops from the eye onto the path `lookM` ahead: what a walker actually
 * does to read the ground under their feet */
const pitch = -Math.atan2(eyeM, lookM);
console.log(`${at[0].toFixed(2)},${at[1].toFixed(2)},${eye.toFixed(2)},${yaw.toFixed(3)},${pitch.toFixed(2)},${hour.toFixed(2)}`);
console.log(`    ground under the eye ${gy.toFixed(2)}, ground at the aim point ${ty.toFixed(2)}, eye ${eyeM} m up, aim ${lookM} m ahead`);
