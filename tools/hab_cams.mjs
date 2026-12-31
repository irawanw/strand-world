// hab_cams.mjs - the HABITAT LAB views as golden cam strings (docs/G13_HABITAT.md 4).
//
// Why: `?cam=` takes a raw `x,z,y,yaw,pitch,tHours` string and tools/golden.mjs
// shoots exactly that, while the lab views live in config/habitat/labPlots.ts as
// a stand + an eye above the measured ground. This prints the same cameras in the
// wire format, so a lab view becomes a plate without anyone re-typing a number
// that a re-survey would silently invalidate.
//
// Usage: node tools/hab_cams.mjs [--views m1,m2,m3] [--out tools/golden_cams_h3.json]
//        [--plot rockBench]  - which preset to read the views from; without it the
//        default plot (meadowSlope) is what the module arms itself with.
//        (no --out: print to stdout)
//
// Then:  timeout 60 node tools/golden.mjs --label h3m1 --cams tools/golden_cams_h3.json \
//          --noBuild --remoteDist --query '&habitatLab=1&plot=meadowSlope'
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : dflt;
};

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const lab = await server.ssrLoadModule('/src/config/habitatLab.ts');
const plot = arg('plot', null);
if (plot) lab.armHabitatLab(true, plot);
const poses = lab.habitatLabPoses();
await server.close();

const want = arg('views', 'm1,m2,m3').split(',');
const rows = [];
for (const name of want) {
  const key = `hab_${name}`;
  const p = poses[key];
  if (!p) {
    console.error(`no lab view "${name}" (have: ${Object.keys(poses).join(', ')})`);
    process.exit(1);
  }
  rows.push({ name, cam: `${p.x.toFixed(1)},${p.z.toFixed(1)},${p.y.toFixed(2)},${p.yaw.toFixed(3)},${p.pitch.toFixed(3)},${(p.timeOfDay * 24).toFixed(2)}` });
}
const json = JSON.stringify(rows, null, 1);
const out = arg('out', null);
if (out) writeFileSync(out, json + '\n');
console.log(json);
if (out) console.error(`wrote ${out}`);
