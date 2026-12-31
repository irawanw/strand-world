/* rtlab_r1c.mjs - R1c gate: policy/world at 4 cams, s=0.67, pass A/B/C table.
 * Uses runArms with r1c.html. Prints one RTR1C line per arm.
 */
import { launchChrome } from './lib/chrome.mjs';
import { startStaticServer } from './lib/staticServer.mjs';
import { runArms } from './lib/rtlab_common.mjs';

const tag = process.argv[2] || 'r1c';
const server = await startStaticServer({ root: './dist-r1c' });
const browser = await launchChrome({ gpu: 'webgpu', uncapped: true, extra: ['--ignore-certificate-errors', '--force-device-scale-factor=1'], protocolTimeout: 900000 });
const arms = [];
for (const scene of ['policy', 'world']) for (const cam of ['poc_ground', 'poc_meadow', 'poc_aerial', 'poc_oak']) {
  arms.push([`scene=${scene}&cam=${cam}&s=0.67&frames=60&warm=20`, { scene, cam }]);
}
try { await runArms(browser, server, arms, tag, 'RTR1C', 'r1c.html'); }
finally { await browser.close(); await server.close(); }
process.exit(0);
