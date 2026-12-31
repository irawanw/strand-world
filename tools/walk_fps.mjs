/* walk_fps.mjs - local driver for the REAL-INPUT fps run (the work is in
 * bench/remote/walk_fps.mjs, on the 3060): load the DEPLOYED URL like a player, click,
 * hold W, time every rAF frame. This is the only fps number the repo quotes - `fps_gate`
 * measures the lab harness, and on 11-09 it said lab 55 while the real page ran 19.
 * Usage: node tools/walk_fps.mjs --url '<deployed url>' [--secs 12] [--gpu 1] [--walk 1]
 *        One arm per run: two arms in one boot blows the 60 s cap the box is shared under.
 * Output: one JSON line per arm - fps, p50/p95/p99 frame ms, mainMs (the driver's own
 *         task-time per frame), the GPU timer's per-pass ms when --gpu 1, console counts.
 * Invariants: the URL is quoted for the remote shell; only our script is killed on
 *   failure, never Chrome (the box is shared); the run goes through the golden flock.
 * How to change safely: keep one arm per invocation (the ledger's rows are comparable
 *   because each arm had its own boot). */
import { createRemote, flag } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const URL_ = arg('--url', 'https://strand.example.com/preview/?seed=7&pose=c1&bench=1&debug=1');
const remote = createRemote({ timeout: 360000, label: 'walk fps' });

try {
  remote.shipHarness();
  remote.shipChromeFlags();
  remote.shipScript('walk_fps.mjs');
  const out = remote.runScript('walk_fps.mjs', ` ${arg('--secs', '12')} '${URL_}'`, {
    cwd: true,
    env: `GPU=${arg('--gpu', '1')} WALK=${arg('--walk', '1')}`
  });
  console.log(out.trim());
} catch (e) {
  remote.killScript('walk_fps.mjs');
  remote.offline(e);
}
remote.killScript('walk_fps.mjs');
