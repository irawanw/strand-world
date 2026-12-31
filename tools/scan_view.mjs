// scan_view.mjs - throwaway: find ridge viewpoints for seed 7 (P1.3p poses).
// Loads HeightV1 through Vite SSR and scans the ±1.8 km area.
import { createServer } from 'vite';

const s = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
const m = await s.ssrLoadModule('/src/world/height/height.ts');
await s.close();
const H = new m.HeightV1(7);

let best = null;
for (let x = -1800; x <= 1800; x += 16)
  for (let z = -1800; z <= 1800; z += 16) {
    const h = H.heightAt(x, z);
    if (!best || h > best.h) best = { x, z, h: Math.round(h) };
  }
console.log('peak', JSON.stringify(best));

const yawTo = (cx, cz, tx, tz) => Math.atan2(-(tx - cx), -(tz - cz)); // yaw 0 faces -Z
for (const [cx, cz] of [[0, 0], [best.x * 0.4, best.z * 0.4], [best.x * 0.7, best.z * 0.7], [-best.x * 0.3, -best.z * 0.3], [600, 900], [-900, -600]]) {
  const g = H.heightAt(cx, cz);
  const y = yawTo(cx, cz, best.x, best.z);
  console.log(`cam(${cx.toFixed(0)},${cz.toFixed(0)}) ground=${g.toFixed(0)} yawToPeak=${y.toFixed(2)}`);
}
