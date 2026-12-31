/* tb1_hero_probe.mjs - driver for bench/remote/hero_probe.mjs (TB1): ships the
 * staged dist + probe to the 3060 and prints the HEROPROBE line.
 * Usage: node tools/tb1_hero_probe.mjs ['/?seed=7&...&hero=1&cam=...'] [pts-json] */
import { createRemote } from './lib/remote.mjs';

const url = process.argv[2] ?? '/?seed=7&debug=1&real=1&hero=1';
const pts = process.argv[3];
const remote = createRemote({ timeout: 300_000, label: 'hero probe' });
remote.shipDistFrom('.');
remote.shipHarness();
remote.shipChromeFlags();
remote.shipScript('hero_probe.mjs');
try {
  const env = pts ? `PTS='${pts}' ` : '';
  console.log(remote.runScript('hero_probe.mjs', ` '${url}'`, { cwd: true, env }).trim());
} finally {
  remote.killScript('hero_probe.mjs');
}
