/* impprobe.mjs - capture console errors for the impostor review page. */
import { launchChrome } from './lib/chrome.mjs';
const browser = await launchChrome({ gpu:'webgl', extra:['--ignore-certificate-errors'], protocolTimeout:900000 });
const page = await browser.newPage();
const logs=[]; page.on('console', m=>{ if(m.type()==='error'||m.text().includes('impmatch')||m.text().includes('Shader')) logs.push(m.type()+': '+m.text().slice(0,600)); });
page.on('pageerror', e=>logs.push('PAGEERROR: '+String(e).slice(0,600)));
await page.goto('https://strand.example.com/preview/?bakepack=oak&bench=1&wind=0&impmatch=1&impmode=imp',{waitUntil:'load',timeout:120000});
await new Promise(r=>setTimeout(r,60000));
console.log(logs.slice(0,20).join('\n---\n'));
await browser.close(); process.exit(0);
