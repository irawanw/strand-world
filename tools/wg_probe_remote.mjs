/* wg_probe_remote.mjs — local driver for the WebGPU adapter probe.
 * Purpose: prove, from THIS box without opening a browser here (AGENTS.md
 * "NO BROWSER ON THIS BOX"), that the 3060 box's headless Chrome exposes a real
 * WebGPU adapter (RTX 3060, not SwiftShader/null) and which features it has.
 * Flow: ship bench/remote/wg_probe.mjs + its harness, ssh node it, parse the JSON
 * line, print it. One run per invocation; the remote script closes its own Chrome.
 * Inputs: `--variant`, `--flags "a,b"` (forwarded verbatim).
 * Exit: 0 = hardware adapter usable, 2 = box offline or probe failed.
 * How to change safely: the flag set lives in bench/remote/wg_probe.mjs next to
 * the two traps it works around; this file only ships and runs it. */
import { createRemote } from './lib/remote.mjs';

const remote = createRemote({ timeout: 180000, label: 'probe' });
const argv = process.argv.slice(2);
const extra = argv.filter((a) => a.startsWith('--'));

let json;
try {
  remote.ensureDirs();
  remote.shipFiles('wg_probe.mjs');
  const out = remote.runScript('wg_probe.mjs', extra.map((a) => `'${a}'`).join(' '));
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.offline(e);
}
console.log(JSON.stringify(json, null, 2));
process.exit(json.ok ? 0 : 2);
