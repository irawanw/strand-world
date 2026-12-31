// a5_sun_probe.mjs - read the shared light uniforms at the A5 shot time on the 3060.
// Purpose: measure the terrain's sunlit irradiance (U.uKeyColor) and compare it to
// the Cloud Lab uTrace.direct = uKeyColor * sunGain (A5 step 3).
// Inputs: the deployed /x10cloud2/ URL; outputs: one JSON line with key/sky/ground
// RGB and the uTrace.direct ratio. Run under flock ~/strand-golden.lock on the 3060.
import puppeteer from 'puppeteer-core';
import { chromeArgs } from './chrome-flags.mjs';

const b = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: chromeArgs('webgpu', { uncapped: true, extra: ['--ignore-certificate-errors'] }),
});
const p = await b.newPage();
await p.goto('https://strand.example.com/x10cloud2/?cam=-1868.9,-3855.6,14.4,2.6855,0.3675,8.40&cloudFreezeT=20.0',
  { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 20000));
const dump = await p.evaluate(() => globalThis.__STRAND?.uniformDump?.() ?? []);
const pick = (name) => dump.find((d) => d.k === name && Array.isArray(d.v))?.v;
const key = pick('uKeyColor');
const sky = pick('uSkyColor');
const ground = pick('uGroundColor');
const gain = 1.35;
console.log(JSON.stringify({
  uKeyColor: key, uSkyColor: sky, uGroundColor: ground,
  uTrace_direct_current: key?.map((v) => v * gain),
  ratio_current: gain,
}));
await b.close();
