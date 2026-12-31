/* msaa_probe.mjs (driver) - ship and run bench/remote/msaa_probe.mjs on the 3060 under the GPU lock.
 * Usage: node tools/msaa_probe.mjs <prefix> '<full url>' [settle-ms] [extra-ms]
 * Outputs: the probe's JSON line; pulls shots/<prefix>/. Transport only. */
import { createRemote } from './lib/remote.mjs';
const remote = createRemote({ timeout: 240000, label: 'msaa' });
const [prefix = 'msaa', url = '', settle = '38000', extra = '10000'] = process.argv.slice(2);
try {
  remote.ensureDirs([`shots/${prefix}`]);
  remote.shipFiles('msaa_probe.mjs');
  const out = remote.runScript('msaa_probe.mjs', `'${prefix}' '${url}' '${settle}' '${extra}'`, { cwd: true });
  console.log(out.trim().split('\n').at(-1));
  remote.killScript('msaa_probe.mjs');
  remote.pull(`shots/${prefix}`, `shots/${prefix}`);
} catch (e) { remote.offline(e); }
