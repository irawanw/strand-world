/* pop_detect.mjs - local driver for the S0 grass-pop detector (the work is in
 * bench/remote/pop_detect.mjs, on the 3060). Flow: ship the harness script ->
 * ssh under the golden flock with the standard 60 s cap -> parse the JSON ->
 * pull the frames back into bench/pop/<task>/ -> print the pop regions.
 * Usage: node tools/pop_detect.mjs --task s0_on [--distOnBox]
 *          [--pose x,z,yaw,pitch] [--dist 6] [--everyMs 100]
 *          [--query '&habitatLab=1&comp=meadowSlope'] [--pct 0.06] [--minPx 120]
 *        Arms: no --query = the shipped live look; with --query = the lab plot.
 *        Run BOTH: a pop that shows with no --query is a LIVE pop and the planner
 *        decides, per S0.
 * Output: bench/pop/<task>.json + bench/pop/<task>/f*.png, and one line per pop
 *         region: frame, tile, grass px now vs its recent level, the jump in px and
 *         %, and the camera position, so the worst spot can be cut into a strip.
 * Exit code: 0 = no pop region found, 1 = at least one, 2 = box offline.
 * Invariants: query single-quoted for the remote shell; only our script is killed
 *   on failure, never Chrome (the box is shared); frames come back through pull(),
 *   which takes the lock like every other transfer. */
import fs from 'node:fs';
import path from 'node:path';
import { createRemote, flag, HOST, REMOTE, SSH } from './lib/remote.mjs';

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);
const TASK = arg('--task', 'pop');
const remote = createRemote({ timeout: 360000, label: 'pop detector' });

const args =
  ` --pose '${arg('--pose', '-1813.72,-4050.18,2.878,-0.28')}'` +
  ` --dist ${arg('--dist', '6')} --everyMs ${arg('--everyMs', '100')}` +
  ` --mode ${arg('--mode', 'walk')} --jumps ${arg('--jumps', '3')}` +
  ` --route '${arg('--route', 'w:2;i:1.5;w:2;i:1.5;t:90;i:1.5;w:2;i:1.5;s:2;i:1.5')}'` +
  ` --stepM ${arg('--stepM', '8')} --holdS ${arg('--holdS', '3')}` +
  ` --pct ${arg('--pct', '0.06')} --minPx ${arg('--minPx', '120')}` +
  ` --medianK ${arg('--medianK', '4')} --grassMargin ${arg('--grassMargin', '8')}` +
  (arg('--query', '') ? ` --query '${arg('--query', '')}'` : '') +
  ' --frames pop_frames --out pop_detect.json';

let json;
try {
  remote.ensureDirs(['dist', 'pop_frames']);
  if (!argv.includes('--distOnBox')) remote.shipDist();
  remote.shipFiles('pop_detect.mjs');
  remote.run('ssh', [...SSH, HOST, `rm -rf ${REMOTE}/pop_frames && mkdir -p ${REMOTE}/pop_frames`]);
  const out = remote.runScript('pop_detect.mjs', args, { cwd: true });
  json = JSON.parse(out.trim().split('\n').at(-1));
} catch (e) {
  remote.killScript('pop_detect.mjs');
  remote.offline(e);
}
remote.killScript('pop_detect.mjs');

const dir = path.join(process.cwd(), 'bench', 'pop', TASK);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(process.cwd(), 'bench', 'pop', `${TASK}.json`), JSON.stringify(json, null, 2));
try {
  remote.pull('pop_frames/*.jpg', dir);
} catch (e) {
  console.error('frames not pulled:', String(e).slice(0, 120));
}

const m = json.meta ?? {};
console.log(`pop[${TASK}] ${m.mode ?? 'walk'} ${m.res ?? ''} tiles ${m.tiles ?? ''} ` +
  `${m.mode === 'hold' ? `${m.jumps} jumps x ${m.stepM} m, ${m.holdS} s still` : `walked ${json.walkedM} m, path ${json.pathM} m`} in ` +
  `${json.frames} frames (${m.rule ?? ''})`);
for (const r of json.pops ?? []) {
  console.log(`  POP frame ${String(r.frame).padStart(3)} tile ${r.tileXY.join(',')} ` +
    `grass ${r.grassPx} px vs level ${r.levelPx} px = +${r.deltaPx} ` +
    `(+${((r.deltaPct ?? 0) * 100).toFixed(1)} %) held; ` +
    (r.jump ? `jump ${r.jump}` : `step ${r.step || '-'}`) + ` at x ${r.x} z ${r.z}`);
}
for (const r of json.blips ?? []) {
  console.log(`  blip frame ${String(r.frame).padStart(3)} tile ${r.tileXY.join(',')} ` +
    `+${r.deltaPx} px (+${((r.deltaPct ?? 0) * 100).toFixed(1)} %), did not hold`);
}
for (const st of m.steps ?? []) {
  console.log(`  step ${st.tok.padEnd(6)} frames ${st.from}-${st.to} x ${st.x} z ${st.z} path ${st.pathM} m`);
}
console.log(`POP ${json.pass ? 'CLEAN' : 'FOUND'} | ${json.pops.length} region(s) in ` +
  `${json.popFrames} frame(s) | ${json.endReason} after ${json.walkedM} m (path ${json.pathM} m) | frames in ${dir}`);
process.exit(json.pass ? 0 : 1);
