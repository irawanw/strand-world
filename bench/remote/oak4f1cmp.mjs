/* oak4f1cmp.mjs - Step F1 visual gate: REAL vs faithful unlit-bake impostor at 25/35 m.
 * One browser, same session, wind frozen, four pages. URL ?oakf1=1 arms the F1 card. */
import fs from 'node:fs';
import { launchChrome } from './lib/chrome.mjs';
const base = process.argv[2] ?? 'https://strand.example.com/preview/';
const out = process.argv[3] ?? '/tmp/oak4f1cmp';
fs.mkdirSync(out, { recursive: true });
const TX=-1828, TZ=-4014, GY=15.6;
function cam(d){ const cx=TX+0.6*d, cz=TZ+0.8*d, cy=GY+2+0.12*d, pitch=Math.atan2(GY+6-cy,d);
  return `cam=${cx.toFixed(1)},${cz.toFixed(1)},${cy.toFixed(1)},0.6435,${pitch.toFixed(3)},8.4`; }
const extra = process.argv[4] ?? '';
const browser = await launchChrome({ extra: ['--ignore-certificate-errors'] });
for (const d of [25,35]) for (const imp of [0,1]) {
  const name = `d${d}_${imp?'imp':'real'}`;
  const p = await browser.newPage(); await p.setViewport({width:1600,height:900});
  await p.goto(`${base}?bench=1&oaklab=1&wind=0&oakf1=${imp}&${extra}&${cam(d)}`,{waitUntil:'load',timeout:120000});
  await p.waitForFunction('!!window.__STRAND',{timeout:120000});
  await new Promise(r=>setTimeout(r,30000));
  const s = await p.evaluate(()=>globalThis.__STRAND.sampleFrames(6));
  const gpu=s.gpuMs??{};
  console.log(JSON.stringify({name, fps:s.fps, gpu:+Object.values(gpu).reduce((a,b)=>a+b,0).toFixed(2), main:+(gpu.main??0).toFixed(2)}));
  await p.screenshot({path:`${out}/${name}.png`}); await p.close();
}
await browser.close(); process.exit(0);
