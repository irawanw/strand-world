/* x10sea_fix_probe.mjs (driver) — ship and run ONE X10SEA-FIX probe on the 3060.
 * Purpose: single entry point for F1/F2 loads: ship the remote probe + its harness,
 * run it under the shared GPU lock, kill only our script, pull the shot+WGSL dir.
 * Usage: node tools/x10sea_fix_probe.mjs <prefix> '<query>' [settle-ms] [two=0|1] [extra-ms-after-loader] [dump-target]
 * Outputs: prints the probe's JSON; pulls shots/<prefix>/ into shots/<prefix>/ locally.
 * Invariants: ssh failures exit 2 once (createRemote.offline); no local browser.
 * How to change safely: this is transport only; probe behaviour lives in bench/remote. */
import { createRemote } from './lib/remote.mjs';

const remote = createRemote({ timeout: 240000, label: 'x10sea-fix' });
const [prefix = 'probe', query = '', settle = '10000', two = '0', extra = '4000', dump = ''] = process.argv.slice(2);
try {
  remote.ensureDirs([`shots/${prefix}`]);
  remote.shipFiles('x10sea_fix_probe.mjs');
  const out = remote.runScript('x10sea_fix_probe.mjs',
    `'${prefix}' '${query}' '${settle}' '${two}' '${extra}' '${dump}'`, { cwd: true });
  console.log(out.trim().split('\n').at(-1));
  remote.killScript('x10sea_fix_probe.mjs');
  remote.pull(`shots/${prefix}`, `shots/${prefix}`);
} catch (e) {
  remote.offline(e);
}
