/* rtlab_batch.mjs - R1 throughput table: N x s, one browser, reload per arm.
 * Uses the shared runArms helper (rtlab_common.mjs). Prints one RTBATCH line per arm.
 */
import { launchChrome } from './lib/chrome.mjs';
import { startStaticServer } from './lib/staticServer.mjs';
import { runArms } from './lib/rtlab_common.mjs';

const tag = process.argv[2] || 'r1_table';
const server = await startStaticServer({ root: './dist-rtlab' });
const browser = await launchChrome({ gpu: 'webgpu', uncapped: true, extra: ['--ignore-certificate-errors', '--force-device-scale-factor=1'], protocolTimeout: 900000 });
const arms = [];
for (const n of [30000, 300000, 3000000]) for (const s of [0.5, 0.67, 1.0]) {
  arms.push([`n=${n}&s=${s}&cam=forest&frames=60&warm=20`, { n, s }]);
}
try {
  await runArms(browser, server, arms, tag, 'RTBATCH');
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
