/* probe_pose.mjs - throwaway: render ONE arbitrary camera pose headless and
 * print the image stats (+ write the PNG), so a candidate shot pose can be
 * evaluated before it is committed to App.ts POSES / tools/poses.json.
 * Run: node tools/probe_pose.mjs '<pose json>' [name]   (needs `npm run build`)
 * Env STRAND_PROBE_STEPS=<n> advances the simulation that many fixed steps before
 * the shutter, for poses whose picture depends on STATE (wet ground after rain,
 * drifted clouds, a walked route) rather than on the camera alone.
 * Pose keys: x, z, y (metres; omit y for a ground-relative walker pose), yaw,
 * pitch (radians), timeOfDay (0..1). */
import { startLocalProbe, openStrandPage, settle } from './lib/localChrome.mjs';
import { stats } from './imgstats.mjs';

const POSE = process.argv[2] ?? '{}';
const NAME = process.argv[3] ?? 'probe';
const OUT = process.env.STRAND_PROBE_PNG ?? `/tmp/probe_${NAME}.png`;
const STEPS = Number.parseInt(process.env.STRAND_PROBE_STEPS ?? '1', 10);

const { server, browser } = await startLocalProbe();
try {
  const { page } = await openStrandPage(browser, {
    url: server.url,
    query: 'seed=7&pose=default&quality=low',
    viewport: { width: 1280, height: 720 },
    consoleLevels: ['error', 'warning'],
    onError: (type, message) => console.error(`console:${type}`, message)
  });
  await page.evaluate(`window.__STRAND.setPose(${POSE})`);
  // the player rig needs a step to place the camera on the new pose; state-dependent
  // weather needs many more (see STRAND_PROBE_STEPS)
  await page.evaluate(`window.__STRAND.stepTo(${Number.isFinite(STEPS) ? STEPS : 1})`);
  await settle(page, { timeout: 120000 });
  const info = await page.evaluate('window.__STRAND.info()');
  await page.screenshot({ path: OUT });
  const s = stats(OUT);
  console.log(
    `${NAME} cam=[${(info.camX ?? 0).toFixed(0)},${(info.camY ?? 0).toFixed(0)},` +
      `${(info.camZ ?? 0).toFixed(0)}] calls=${info.calls} drawn=${info.drawn} ` +
      `lod=${JSON.stringify(info.lodStats)}\n  sky=${s.skyPct}% ` +
      `skyBelow=${s.skyBelowPct}% black=${s.blackPct}% mean=${s.meanLum} -> ${OUT}`
  );
} finally {
  await browser.close().catch(() => {});
  await server.close();
}
