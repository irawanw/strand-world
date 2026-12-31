/* rtlab_gate.mjs - R1 REDO c-e: policy/world at 4 cams, s=0.67. Gate policy<=3ms,
 * world<=4ms. Uses the shared runArms helper. Prints one RTGATE line per arm.
 */
import { launchChrome } from './lib/chrome.mjs';
import { startStaticServer } from './lib/staticServer.mjs';
import { runArms } from './lib/rtlab_common.mjs';

const tag = process.argv[2] || 'r1_gate';
const server = await startStaticServer({ root: './dist-rtlab' });
const browser = await launchChrome({ gpu: 'webgpu', uncapped: true, extra: ['--ignore-certificate-errors', '--force-device-scale-factor=1'], protocolTimeout: 900000 });
const arms = [];
for (const scene of ['policy', 'world']) for (const cam of ['poc_ground', 'poc_meadow', 'poc_aerial', 'poc_oak']) {
  // Timing run: stats OFF (atomics serialize ~1M pixels/frame). Visits come from a
  // separate stats-only arm below, whose traceMs is NOT used for the gate.
  arms.push([`scene=${scene}&cam=${cam}&s=0.67&frames=60&warm=20`, { scene, cam, mode: 'timing' }]);
  arms.push([`scene=${scene}&cam=${cam}&s=0.67&frames=20&warm=5&stats=1`, { scene, cam, mode: 'visits' }]);
}
try {
  await runArms(browser, server, arms, tag, 'RTGATE');
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
