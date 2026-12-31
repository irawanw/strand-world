/* rp3_fly.mjs - RP3 wrapper (planner 07:45 + 07:52): run the flight arm recorder
 * (bench/remote/rp3_fly.mjs) for every named arm against the staged dist, one
 * boot per arm, artifacts pulled to /var/tmp/strand/rp3_keep/<arm>/ (the driver's
 * own remote out is wiped on the box, so copy immediately - the p2g lesson).
 * Arms (query extras on `?seed=7&debug=1&cam=<user cam>`):
 *   a real=1 as shipped | b real=0 | c real=1&rk=<every group except TINT,STRIP>
 *   d real=1&rkdef=0 | e pre-RP1 build (run with --dist <75f4de6 dist> --only e)
 * Usage: node tools/rp3_fly.mjs [--noBuild] [--only a,b,c,d] [--dist <dir>]
 * Output: stdout one JSON line per arm; artifacts under /var/tmp/strand/rp3_keep/. */
import fs from 'node:fs';
import path from 'node:path';

process.env.STRAND_BENCH_MAX_S ??= '900';
const { createRemote, flag } = await import('./lib/remote.mjs');
const { shipRunPull } = await import('./lib/shipRun.mjs');

const argv = process.argv.slice(2);
const arg = (n, d) => flag(argv, n, d);

/** REAL_KILLS minus TINT and STRIP (planner 07:45 arm c: real=0 geometry + real
 * colour - the user's original ask). Keep in sync with src/debug/kills.ts. */
const ALL_BUT_COLOUR = [
  'SHADOW', 'VEGSHADOW', 'HORIZON', 'SWARD', 'POST', 'BLOOM', 'GRADE', 'LIGHT', 'SHAPE',
  'SPEC', 'TNORMAL', 'STANDIN', 'GRASS', 'CARDS', 'PLUME', 'GROUND', 'LITTER', 'COVER',
  'POM', 'AIR', 'MINPX', 'REVEAL', 'ROCK', 'STONES', 'TREE', 'BUSH', 'FLOWER', 'ATMOS',
  'DOF', 'SSAO', 'STAGGER', 'IMPOSTOR', 'PALM', 'SCATTER', 'FORB', 'CAUSTICS', 'KEEP'
].join(',');

const ARMS = {
  a: '&real=1',
  b: '&real=0',
  c: `&real=1&rk=${ALL_BUT_COLOUR}`,
  d: '&real=1&rkdef=0',
  e: '&real=1',
  // Planner 07:52 bisect: arm (a) with ONE RP1 default kill removed (`?rkon=` puts
  // that group back on). Whichever arm cleans the dots/dashes names the kill that
  // re-opened an old fix - MINPX undoes R2 FIX.2 (the dotted-dash plate, kills.ts).
  nMinpx: '&real=1&rkon=MINPX',
  nSward: '&real=1&rkon=SWARD',
  nSpec: '&real=1&rkon=SPEC',
  nShape: '&real=1&rkon=SHAPE',
  nTnormal: '&real=1&rkon=TNORMAL'
};

// Planner 07:45 step 2 bisect: arm (c) (all-killed, clean) with ONE group added
// BACK (rk = ALL_BUT_COLOUR minus that group). Whichever arm RE-BLINGS the bright
// dots names the base cause - the feature present in both (a) and (d). Candidates
// are the mid-distance bright-point suspects NOT in the RP1 default-kill list.
const ALL_ARR = ALL_BUT_COLOUR.split(',');
for (const g of ['STANDIN', 'POM', 'SCATTER', 'STONES', 'LITTER', 'COVER', 'CARDS', 'AIR', 'GROUND', 'FLOWER', 'GRASS']) {
  ARMS[`g${g}`] = `&real=1&rk=${ALL_ARR.filter((x) => x !== g).join(',')}`;
}
// Two-group combos: the base cause is not any single group (all gX ~ 0), so test
// the grass-geometry stack that could only dot TOGETHER (blades + card hand-over,
// blades + arch shape) and BLOOM (a bright pass that could amplify any point).
const add = (...gs) => `&real=1&rk=${ALL_ARR.filter((x) => !gs.includes(x)).join(',')}`;
ARMS.gGRASSCARDS = add('GRASS', 'CARDS');
ARMS.gGRASSSHAPE = add('GRASS', 'SHAPE');
ARMS.gBLOOM = add('BLOOM');
ARMS.gGRASSBLOOM = add('GRASS', 'BLOOM');
// Remaining single-group suspects (present in a & d, killed in c, not yet run).
// Queued so the next box batch names the multi-group base cause in one pass.
for (const g of ['SHADOW', 'VEGSHADOW', 'HORIZON', 'POST', 'GRADE', 'LIGHT', 'PLUME',
  'REVEAL', 'ROCK', 'TREE', 'BUSH', 'ATMOS', 'DOF', 'SSAO', 'STAGGER', 'IMPOSTOR',
  'PALM', 'FORB', 'CAUSTICS', 'KEEP']) {
  ARMS[`g${g}`] = `&real=1&rk=${ALL_ARR.filter((x) => x !== g).join(',')}`;
}

const remote = createRemote({ timeout: 900000, label: 'rp3 fly' });
remote.build(argv.includes('--noBuild'));
const only = (arg('--only', 'a,b,c,d')).split(',').filter(Boolean);
const dist = arg('--dist', '');
const shot1 = arg('--shot1to1', ''); // save a 1:1 frame; forward to the driver
const keep = arg('--keep', ''); // keep-dir override (before/after must not collide)
for (const arm of only) {
  const q = ARMS[arm];
  if (!q) throw new Error(`rp3_fly: unknown arm ${arm}`);
  console.log(`== arm ${arm} ${new Date().toISOString().slice(11, 16)}`);
  const localDir = `/var/tmp/strand/rp3_keep/${keep || arm}`;
  fs.rmSync(localDir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(localDir), { recursive: true }); // scp creates `arm` itself
  shipRunPull(remote, {
    script: 'rp3_fly.mjs',
    args: ` --arm ${arm} --q '${q}'${shot1 ? ` --shot1to1 ${shot1}` : ''}`,
    outRel: `rp3_${arm}`,
    localDir,
    dist
  });
}
