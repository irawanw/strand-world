/* eslint-disable no-undef -- this script runs in the PAGE through page.evaluate;
 * `window`/`document` are the browser's, and node only ever reads the file. */
/* plant_dump.mjs - P3h (planner 03:00): do the SAME plants stand in both arms?
 *
 * Purpose: `?trail=` used to reshuffle the whole meadow, not just trample the
 * strip: the cell's plant COUNT came from weights the path influenced, and one
 * different draw moves every later plant in the cell. This asks the live page
 * where each species actually stands (`__STRAND.forbDump`, the drawn cells) for
 * two URLs and answers three questions per species:
 *   moved  - a plant in the second arm whose (x,z) is in neither arm's key set,
 *   changed - same (x,z) but a different headD/stemH,
 *   dropped - a plant of the first arm that the second arm does not draw.
 * The rule is: the second arm may only DROP (the trample, inside kill+graze);
 * it may never MOVE or RESIZE. So `moved` and `changed` must be 0.
 * Inputs: 2+ URLs (first = the reference, usually live). `--limit N` per species.
 * Outputs: one JSON line per arm and one per species pair on stdout.
 * Invariants: read-only; one Chrome; every run under ~/strand-golden.lock.
 * How to change safely: keys are rounded the way forbDump rounds them (2 dp for
 * x/z, 3 dp for the sizes) - do not tighten that, the bake is exact and a looser
 * key would hide a real move. */
import puppeteer from 'puppeteer-core';

const CHROME = '/usr/bin/google-chrome';
const argv = process.argv.slice(2);
const num = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? Number(argv[i + 1]) : dflt;
};
const urls = argv.filter((a) => a.startsWith('http'));
const limit = num('limit', 4000);
const SPECIES = ['dandelion', 'daisy', 'yarrow'];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--no-sandbox']
});

/** @param {import('puppeteer').Page} p */
async function dump(p) {
  return p.evaluate(
    (lim, n) =>
      Array.from({ length: n }, (_, sp) =>
        window.__STRAND.forbDump(sp, lim).map((r) => `${r.x}|${r.z}|${r.headD}|${r.stemH}|${r.cell}`)
      ),
    limit,
    SPECIES.length
  );
}

const sets = [];
for (const url of urls) {
  const p = await browser.newPage();
  await p.setViewport({ width: 1280, height: 720 });
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.waitForFunction('window.__STRAND && !document.getElementById("loader")', { timeout: 60000 });
  /* walk-free settle: the cells stream in over the first seconds, and a dump
   * taken mid-stream would report a plant as "dropped" for no reason */
  await new Promise((r) => setTimeout(r, 9000));
  sets.push({ url, arms: await dump(p) });
  await p.close();
}

console.log(JSON.stringify({ arms: sets.map((s) => ({ u: s.url.slice(-46), n: s.arms.map((a) => a.length) })) }));
for (let sp = 0; sp < SPECIES.length; sp++) {
  const ref = new Set(sets[0].arms[sp]);
  for (let k = 1; k < sets.length; k++) {
    const cur = sets[k].arms[sp];
    const curSet = new Set(cur);
    const posOf = (key) => {
      const f = key.split('|');
      return `${f[0]}|${f[1]}`;
    };
    const refPos = new Map([...ref].map((key) => [posOf(key), key]));
    const curPos = new Map(cur.map((key) => [posOf(key), key]));
    let moved = 0;
    let changed = 0;
    for (const [pos, key] of curPos) {
      const r = refPos.get(pos);
      if (r === undefined) moved++;
      else if (r !== key) changed++;
    }
    const dropped = [...ref].filter((key) => !curSet.has(key)).length;
    const added = cur.filter((key) => !ref.has(key)).length;
    console.log(
      JSON.stringify({
        species: SPECIES[sp],
        arm: k,
        ref: ref.size,
        cur: curSet.size,
        moved,
        changed,
        dropped,
        added,
        pos_ref: refPos.size,
        pos_cur: curPos.size,
        /* where they fell: a planner gate is about WHERE, not only how many */
        dropped_xy: [...ref]
          .filter((key) => !curSet.has(key))
          .slice(0, 400)
          .map((key) => {
            const f = key.split('|');
            return [Number(f[0]), Number(f[1])];
          })
      })
    );
  }
}
await browser.close();
