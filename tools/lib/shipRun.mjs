/* shipRun.mjs - the shared "ship dist + one bench script, run it under the
 * golden flock" sequence for the P2g drivers (p2g_flicker, p2g_real). Lives
 * here so the two drivers do not duplicate the block the structure checker
 * counts (dupBlocks). `args` carries the driver's own flags; the script gets
 * `--out <REMOTE>/<outRel>` appended (an absolute path on the box). */
import { HOST, REMOTE, SSH, lockCmd } from './remote.mjs';

export function shipAndRun(remote, { script, args, outRel, dist }) {
  remote.run('ssh', [...SSH, HOST, `rm -rf ${REMOTE}/${outRel}`]);
  remote.ensureDirs(['dist', outRel]);
  if (dist) remote.shipDistFrom(dist);
  else remote.shipDist();
  remote.shipFiles(script);
  return remote.run('ssh', [...SSH, HOST,
    lockCmd(`cd ${REMOTE} && node ${REMOTE}/${script}${args} --out ${REMOTE}/${outRel}`)]);
}

/** Ship, run, kill the script, pull the small artifacts, echo stdout. Both P2g
 * drivers end the same way; one copy here keeps dupBlocks at 0. */
export function shipRunPull(remote, { script, args, outRel, localDir, dist }) {
  let out = '';
  try {
    out = shipAndRun(remote, { script, args, outRel, dist });
  } catch (e) {
    remote.killScript(script);
    remote.offline(e);
  }
  remote.killScript(script);
  remote.pull(outRel, localDir);
  for (const line of out.trim().split('\n').slice(0, -1)) console.log(line);
  console.log(out.trim().split('\n').at(-1));
  console.log('artifacts ->', localDir);
  return out;
}
