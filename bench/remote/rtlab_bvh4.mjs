/* rtlab_bvh4.mjs - R1 REDO f.2: BVH4 vs BVH2(Morton), policy/world at 2 cams.
 * Uses runArms. Prints one RTB4 line per arm.
 */
import { launchChrome } from './lib/chrome.mjs';
import { startStaticServer } from './lib/staticServer.mjs';
import { runArms } from './lib/rtlab_common.mjs';

const server = await startStaticServer({ root: './dist-rtlab' });
const browser = await launchChrome({ gpu: 'webgpu', uncapped: true, extra: ['--ignore-certificate-errors', '--force-device-scale-factor=1'], protocolTimeout: 900000 });
const arms = [];
for (const bvh of ['morton', 'bvh4']) for (const scene of ['policy', 'world']) for (const cam of ['poc_ground', 'poc_oak']) {
  arms.push([`scene=${scene}&cam=${cam}&bvh=${bvh}&s=0.67&frames=60&warm=20`, { bvh, scene, cam }]);
}
try { await runArms(browser, server, arms, 'r1_bvh4', 'RTB4'); }
finally { await browser.close(); await server.close(); }
process.exit(0);
