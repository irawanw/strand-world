/* rtlab_sah.mjs - R1 REDO f.1: measure bvh=sah vs morton on policy/world at 2 cams.
 * Uses runArms. Prints one RTSAH line per arm.
 */
import { launchChrome } from './lib/chrome.mjs';
import { startStaticServer } from './lib/staticServer.mjs';
import { runArms } from './lib/rtlab_common.mjs';

const server = await startStaticServer({ root: './dist-rtlab' });
const browser = await launchChrome({ gpu: 'webgpu', uncapped: true, extra: ['--ignore-certificate-errors', '--force-device-scale-factor=1'], protocolTimeout: 900000 });
const arms = [];
for (const bvh of ['morton', 'sah']) for (const scene of ['policy', 'world']) for (const cam of ['poc_ground', 'poc_oak']) {
  arms.push([`scene=${scene}&cam=${cam}&bvh=${bvh}&s=0.67&frames=60&warm=20`, { bvh, scene, cam }]);
}
try { await runArms(browser, server, arms, 'r1_sah', 'RTSAH'); }
finally { await browser.close(); await server.close(); }
process.exit(0);
