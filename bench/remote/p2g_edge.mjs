/* p2g_edge.mjs - P2g step 2A (planner 05:40): the user's cam 1, where the VERY
 * LAST ROW of far trees flashes together while flying. At 1353x664, real
 * input (synthetic window keys - CDP input never reaches this harness page;
 * the player listens on window, so the handler is identical) fly forward 3 s
 * and record: (a) every rendered frame (frameRec crop over the far row),
 * (b) the per-rebuild edge log (window.__EDGE - scale, CPU edge, shader edge,
 * ADDED/REMOVED cells with distance, aBirth and CPU f(d)). Outputs on the box
 * (RP1 RULE): edge_B.json (the table), rows_edge.json, edge_B.jpg (24-frame
 * strip at 3x, caption `f<frame> x<camX> +<add> -<rem>` cumulative). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { flag, warmSettleQuiet, runStrandProbe } from './lib/harness.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist');
const argv = process.argv;
const arg = (n, d) => flag(argv, n, d);
const SEED = arg('--seed', '7');
const SECS = Number(arg('--secs', '3'));
const CAM = arg('--cam', '-1940.9,-4408.6,233.9,2.84,-0.47,8.40');
const CROP = arg('--crop', '456,150,440,130').split(',').map(Number);
const SHEET_FROM = Number(arg('--sheetFrom', '24'));
const SHEET_N = Number(arg('--sheetN', '24'));
const OUT = arg('--out', '/var/tmp/strand/p2g_edge_B');
const [VW, VH] = arg('--vp', '1353,664').split(',').map(Number);
const VP = { width: VW, height: VH, deviceScaleFactor: 1 };
fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log('[p2gedge]', ...a);

const synthKey = (page, type, code) =>
  page.evaluate(`window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', bubbles: true }))`);

const summary = await runStrandProbe(
  {
    root: ROOT, seed: Number(SEED),
    query: `&debug=1&real=1&cam=${CAM}`,
    viewport: VP, onError: (t, m) => log('pageerr', t, m)
  },
  async ({ page, backend }) => {
    await warmSettleQuiet(page, log);
    await page.evaluate('(() => window.__EDGE && (window.__EDGE.reset(), true))()');
    const mode = await page.evaluate(
      "(() => window.__APP?.systems.find((s) => s.rig)?.rig?.mode ?? 'n/a')()");
    await page.mouse.click(676, 332);
    await page.evaluate(
      `window.__STRAND.frameRecStart({ crops: [{ x: ${CROP[0]}, y: ${CROP[1]}, w: ${CROP[2]}, h: ${CROP[3]} }],
        maxFrames: 420, keepRaw: true })`
    );
    await synthKey(page, 'keydown', 'KeyW');
    await new Promise((r) => setTimeout(r, 1000));
    // rAF fps mid-flight WITHOUT the recorder's readPixels in the way.
    const [fps, cpuMs] = await page.evaluate(
      'new Promise((r) => { let n = 0, m = 0, c = 0; const t0 = performance.now();' +
      ' const f = () => { n++; if (n % 10 === 0) { m++; c += window.__HAB?.stats?.().cpuMs ?? window.__STRAND?.frameStats?.cpuFrameMs ?? 0; }' +
      ' performance.now() - t0 < 1500 ? requestAnimationFrame(f) : r([n / 1.5, m ? c / m : 0]); };' +
      ' requestAnimationFrame(f); })'
    );
    await new Promise((r) => setTimeout(r, Math.max(0, SECS * 1000 - 2500)));
    await synthKey(page, 'keyup', 'KeyW');
    await new Promise((r) => setTimeout(r, 250));
    // Stamp each row with the cumulative ADDED/REMOVED cell count at its time
    // (simSteps / 60 = seconds, the same clock uTime ticks on).
    await page.evaluate(`window.__STRAND.frameRec.get(false).then((g) => {
      const rows = window.__EDGE.rows;
      let na = 0, nr = 0, i = 0;
      for (const r of g.rows) {
        const t = r.s / 60;
        while (i < rows.length && rows[i].t <= t) { na += rows[i].added.length; nr += rows[i].removed.length; i++; }
        r.na = na; r.nr = nr;
      }
      return g.rows.length;
    })`);
    const jpg = await page.evaluate(
      `window.__STRAND.frameRec.sheet(${SHEET_FROM}, ${SHEET_N}, 3, 12,
        (r) => 'f' + r.f + ' z' + r.cam[2] + ' +' + r.na + ' -' + r.nr)`
    );
    const rows = await page.evaluate('window.__STRAND.frameRec.get(false).then((g) => g.rows)');
    const edge = await page.evaluate('JSON.parse(JSON.stringify(window.__EDGE.rows))');
    await page.evaluate('window.__STRAND.frameRecStop()');
    fs.writeFileSync(path.join(OUT, 'rows_edge.json'), JSON.stringify(rows));
    fs.writeFileSync(path.join(OUT, 'edge_B.json'), JSON.stringify(edge));
    if (jpg) fs.writeFileSync(path.join(OUT, 'edge_B.jpg'), Buffer.from(jpg.split(',')[1], 'base64'));
    const moved = rows.length > 1 ? Math.hypot(rows.at(-1).cam[0] - rows[0].cam[0], rows.at(-1).cam[2] - rows[0].cam[2]) : 0;
    const fAdd = Math.max(0, ...edge.flatMap((r) => r.added.map((c) => c.f)));
    const fRem = Math.max(0, ...edge.flatMap((r) => r.removed.map((c) => c.f)));
    const freshAdd = edge.reduce((a, r) => a + r.added.filter((c) => c.birth >= r.t - 0.4).length, 0);
    return {
      backend: backend.actual, rigMode: mode, fpsMidFlight: Math.round(fps), cpuMidFlight: +cpuMs.toFixed(1), frames: rows.length, movedM: +moved.toFixed(1),
      edgeRebuilds: edge.length,
      addedCells: edge.reduce((a, r) => a + r.added.length, 0),
      removedCells: edge.reduce((a, r) => a + r.removed.length, 0),
      freshAdd, fAdd: +fAdd.toFixed(3), fRem: +fRem.toFixed(3),
      remWhy: edge.flatMap((r) => r.removed.map((c) => c.why)).reduce((m, w) => ((m[w] = (m[w] || 0) + 1), m), {}),
      maxInst: Math.max(...edge.map((r) => r.inst)), cap: edge[0]?.cap ?? -1,
      stopMin: Math.min(...edge.map((r) => r.stop)),
      scaleMin: Math.min(...edge.map((r) => r.scale)), scaleMax: Math.max(...edge.map((r) => r.scale))
    };
  }
);
console.log(JSON.stringify(summary));
