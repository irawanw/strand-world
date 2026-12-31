/* te1_sheet.mjs - LOCAL driver for the TE1 kind sheets (planner 10:06 step 2 /
 * 11:06 step b: "one 1:1 PNG per kind, raw stays on the 3060").
 * Flow: build (or --noBuild) -> ship dist + bench/remote/te1_sheet.mjs -> run it
 * under the golden flock on the 3060 -> pull ONLY the PNGs into --pull (default
 * /var/tmp/strand/te1_sheet, the planner copies them to /var/www/strand/review/te1).
 * The remote writes nothing else back; the raw page state stays on the box.
 * Usage: node tools/te1_sheet.mjs --kinds ash_small,pine_large [--noBuild]
 *        [--cam x,z,y,yaw,pitch,tHours] [--cams n:cam|n2:cam] [--solo on|off]
 *        [--arms ez|v1,ez] [--w 1600] [--h 900] [--hold 2600]
 *        [--pull <dir>] [--dist <dir>]
 * `--solo off --arms v1,ez --cams ...` is the before|after form: the same cam and
 * seed booted twice, once with `?ezv1=1` (today's trees) and once on the default
 * ez-tree grove, one PNG per arm.
 * Invariants: ONE remote run per invocation (shared GPU, AGENTS.md), our own
 * script killed on every exit path, never another user's Chrome. Exit 2 = 3060
 * offline. A sheet run is longer than the 60 s bench cap, so this raises
 * STRAND_BENCH_MAX_S for itself (a kind boot is the slow part, not the render). */
import fs from 'node:fs';

process.env.STRAND_BENCH_MAX_S ??= '1200';
const { createRemote, flag } = await import('./lib/remote.mjs');
const { shipRunPull } = await import('./lib/shipRun.mjs');

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const KINDS = arg('--kinds', [
  'ash_small', 'ash_medium', 'ash_large', 'aspen_small', 'aspen_medium', 'aspen_large',
  'oak_small', 'oak_medium', 'oak_large', 'pine_small', 'pine_medium', 'pine_large',
  'bush_1', 'bush_2', 'bush_3'
].join(','));
const ARMS = arg('--arms', 'ez');
const SOLO = arg('--solo', 'on');
/** The run's dir name says what the run draws: 15 kind sheets, or the whole-grove
 * pair frames. A pair run must not look like, or overwrite, a sheet run. */
const OUTD = `te1_sheet_${SOLO === 'off' ? 'grove' : `${KINDS.split(',').length}k`}` +
  `${ARMS !== 'ez' ? '_pairs' : ''}`;
/** Defaults to the run's OWN dir: a second run (the before|after pairs) must not
 * `rmSync` the sheet PNGs it pulled before the planner copied them. */
const localDir = arg('--pull', `/var/tmp/strand/${OUTD}`);

const remote = createRemote({ timeout: 1_500_000, label: 'te1 sheet' });
remote.build(argv.includes('--noBuild'));

const args =
  ` --kinds ${KINDS}` +
  ` --w ${arg('--w', '1600')} --h ${arg('--h', '900')} --hold ${arg('--hold', '2600')}` +
  (arg('--cam', '') ? ` --cam '${arg('--cam', '')}'` : '') +
  (arg('--pose', '') ? ` --pose '${arg('--pose', '')}'` : '') +
  (arg('--cams', '') ? ` --cams '${arg('--cams', '')}'` : '') +
  (arg('--solo', '') ? ` --solo '${arg('--solo', '')}'` : '') +
  (arg('--arms', '') ? ` --arms '${arg('--arms', '')}'` : '') +
  (arg('--heights', '') ? ` --heights '${arg('--heights', '')}'` : '');

fs.rmSync(localDir, { recursive: true, force: true });
fs.mkdirSync(localDir, { recursive: true });
shipRunPull(remote, {
  script: 'te1_sheet.mjs', args, outRel: OUTD, localDir,
  dist: arg('--dist', '')
});
