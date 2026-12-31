/* r5diag.mjs — one-off diagnostic: dump the FULL browser console for the isolated rung-5
 * impostor plate, to see whether [isolate]/[imprung] fire and whether the shader compiles.
 * Runs on the 3060 box only (no local browser). Header added for no-litter rule. */
import { launchChrome } from './lib/chrome.mjs';
const browser = await launchChrome({ gpu:'webgl', extra:['--ignore-certificate-errors'], protocolTimeout:900000 });
try {
  const page = await browser.newPage();
  await page.setViewport({width:1600,height:900});
  page.on('console', m => console.log('CONSOLE',m.type(),m.text().slice(0,600)));
  page.on('pageerror', e => console.log('PAGEERROR',String(e).slice(0,800)));
  page.on('requestfailed', r => console.log('REQFAIL',r.url().slice(0,160),r.failure()?.errorText));
  page.on('response', r => { if (r.url().includes('.png')) console.log('RESP',r.status(),r.url().slice(-60)); });
  await page.goto('https://strand.example.com/preview/?oak=sotm&oakseed=23&wind=0&isolate=1&terrain=0&sky=0&sea=0&blades=0&dan=0&packreview=pack&imprung=5&impdbg=6&bench=1',{waitUntil:'load',timeout:120000});
  await page.waitForFunction(() => !!(globalThis.__STRAND && globalThis.__PACKREVIEW),{timeout:180000});
  await new Promise(r=>setTimeout(r,15000));
  const d = await page.evaluate(() => {
    const s = globalThis.__STRAND;
    const scene = s?.scene ?? s?.deps?.scene;
    const kids = scene ? scene.children.map(c => ({ type:c.type, vis:c.visible, frust:c.frustumCulled,
      mat: c.material?.type, rung: c.material?.uniforms?.uRung?.value, dbg: c.material?.uniforms?.uDebug?.value,
      centre: c.material?.uniforms?.uCentre?.value?.toArray?.() })) : [];
    return { keys: Object.keys(s ?? {}), kidCount: kids.length, impostors: kids.filter(k => k.rung !== undefined) };
  });
  const t = await page.evaluate(() => {
    const T = globalThis.__IMPRUNG_TEX;
    if (!T) return 'no global';
    return Object.entries(T).map(([k,v]) => ({ k, image: !!v.image, w: v.image?.width, h: v.image?.height, src: v.image?.src?.slice?.(-50), version: v.version }));
  });
  console.log('TEX',JSON.stringify(t));
  const u = await page.evaluate(() => {
    const D = globalThis.__STRAND.uniformDump?.();
    if (!D) return 'no dump';
    return D.filter((r) => /uKey|uSky|uGround|uSun|uAmb|uFog|uLight/i.test(r.k)).slice(0, 40);
  });
  console.log('UNIFORMS',JSON.stringify(u));
  console.log('INFO',JSON.stringify(d));
  await page.screenshot({path:'/var/tmp/strand/r5diag3.png'});
} finally { await browser.close(); }
process.exit(0);
