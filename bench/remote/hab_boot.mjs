/* hab_boot.mjs - remote (3060): how long the HABITAT LAB page takes to boot.
 * Purpose: docs/G13_HABITAT.md 4 sets an H0 gate - the lab must boot in under 20 s
 * with the plot filter live - and `performance.now()` read from inside the page is
 * the page's own clock since navigation, so this measures exactly what the user
 * waits for, not the wall time of a whole golden run (which adds 150 frames, the
 * settle wait and the PNG write).
 * Inputs: --query ('&habitatLab=1' by default; pass '&x=0' style flags to compare).
 * Output: one JSON line {bootMs, loader, frame, calls, forbPlants} on stdout.
 * Invariants: it uses the same harness the gates use (same Chrome flags, same
 * served dist), so the number is comparable with the golden runs; it never writes
 * a file and never leaves Chrome running (the harness closes it).
 * How to change safely: run it from ~/strand-bench with the dist of the build you
 * want to time (rsync the rf dist there first). */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runStrandProbe } from './lib/harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i < 0 ? d : process.argv[i + 1];
};

const out = await runStrandProbe(
  {
    root: ROOT,
    seed: '7',
    query: arg('--query', '&habitatLab=1'),
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
    onError: (t, m) => console.error('[boot]', t, String(m).slice(0, 200))
  },
  async ({ page }) => {
    const r = await page.evaluate(`(() => { const i = window.__STRAND.info();
      return { bootMs: Math.round(performance.now()), loader: !!document.getElementById('loader'),
        frame: i.frame, calls: i.calls, forbPlants: i.forb.plants,
        hab: window.__HAB ? window.__HAB.ready : null }; })()`);
    console.log(JSON.stringify(r));
    return r;
  }
);
process.exit(out && out.frame > 0 ? 0 : 1);
