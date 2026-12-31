/* te3_walk.mjs - LOCAL driver for the TE3 walk-fps pair (planner 13:26/13:52:
 * "walk fps + tris per instance per bucket, pose c1 real=1 WITHOUT the bench=1 audits").
 * Flow: build (or --noBuild) -> ship dist + bench/remote/walk_fps.mjs -> run it on the
 * 3060 with NO url, so the script serves the dist we just shipped and walks its own gate
 * query (`seed=7&pose=c1&real=1&quality=high`: no bench=1, so the seam/alias audits that
 * finding 2 measured are not in the number) -> print the JSON line.
 * Usage: node tools/te3_walk.mjs [--noBuild] [--secs 12] [--query '<extra query>']
 *        [--dist <repo root>]   ship THAT checkout's dist (an A/B against an older
 *        commit without moving this working tree - see the SC1-S2 fps table).
 * Invariants: ONE remote run per invocation; our script killed on every exit path, never
 * another user's Chrome; exit 2 = 3060 offline. */
const { createRemote, flag } = await import('./lib/remote.mjs');
const { shipAndRun } = await import('./lib/shipRun.mjs');

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const q = arg('--query', '');
const remote = createRemote({ timeout: 900_000, label: 'te3 walk' });
remote.build(argv.includes('--noBuild'));
const args = ` --secs ${arg('--secs', '12')} --pose ${arg('--pose', 'c1')}` + (q ? ` --q ${q}` : '');
let out = '';
try {
  out = shipAndRun(remote, { script: 'walk_fps.mjs', args, outRel: 'te3_walk', dist: arg('--dist', '') });
} catch (e) {
  remote.killScript('walk_fps.mjs');
  remote.offline(e);
}
remote.killScript('walk_fps.mjs');
console.log(out.trim());
