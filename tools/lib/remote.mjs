/* remote.mjs — local-side transport to the 3060 box.
 * Purpose: one place for the ssh/rsync/scp choreography every remote probe
 * repeated: build dist/, ensure the remote dir, ship the build plus the harness
 * script and its lib/, run the remote node script, pull results back, and kill
 * ONLY our remote script (never another user's Chrome).
 * Inputs: `createRemote({ timeout, label })`; callers pass their script name and
 * flags, and the returned helpers are bound to one `run()` with that timeout.
 * Outputs: helpers return stdout/paths and never print except `build()` and
 * `offline()`.
 * Invariants: one run per invocation (shared GPU); an ssh failure exits 2 with
 * the "3060 offline" line once, no retry; every kill is scoped to a script path.
 * `bench/remote/lib/` is shipped as a unit, because the bench scripts import it.
 * How to change safely: remote file names, SSH options and the GPU lock live
 * here. A new harness script ships through shipFiles(); a new result dir through
 * ensureDirs(). Anything that renders on the box - a ship or a run - must go
 * through lockCmd()/shipRsync(), never a bare rsync or ssh.
 * The argv parser is re-exported from bench/remote/lib/args.mjs so the two sides
 * have one definition. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { flag, hasFlag } from '../../bench/remote/lib/args.mjs';

export { flag, hasFlag };

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HOST = 'user@gpu-box.local';
export const REMOTE = '~/strand-bench';
export const SSH = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8'];

/* The GPU lock: ONE flock file for both a ship and a run. On 11-06 a probe lost
 * about half its frame time mid-run at an unchanged triangle count - the page
 * keeps fetching terrain tiles and splat textures while it renders, so an rsync
 * that replaced dist/ underneath it made the frames cheaper (docs/G8_PERF.md,
 * "the base is not stable"). A ship therefore takes the same lock a run holds:
 * `shipRsync()` puts `flock` in front of the remote rsync (held for the
 * transfer), `lockCmd()` wraps a remote command. One lock means no ordering
 * rules, but a caller must never wrap what already runs through runScript(). */
export const RUN_LOCK = '~/strand-golden.lock';

/** rsync args that make the remote rsync hold the GPU lock for its transfer. */
export const shipRsync = () => [`--rsync-path=flock ${RUN_LOCK} rsync`];

/* User rule 11-07: a bench run takes under 1 minute. Every remote run is killed at this
 * limit (exit 124), so a tool that outgrows it fails loudly: shrink the tool, not the
 * limit. Time spent waiting for the lock does not count. STRAND_BENCH_MAX_S is only
 * for a long run the user has asked for by name. */
export const BENCH_MAX_S = Number(process.env.STRAND_BENCH_MAX_S ?? 60);

/** Wrap a remote command line so it runs holding the GPU lock, under the time limit. */
export const lockCmd = (cmd) =>
  `flock ${RUN_LOCK} timeout ${BENCH_MAX_S} sh -c ${JSON.stringify(cmd)}`;

const buildDist = (run, skip) => {
  if (skip) return;
  console.log('building dist/ ...');
  run('npx', ['vite', 'build', '--logLevel', 'warn']);
};

const ensureRemoteDirs = (run, dirs) => {
  const list = [REMOTE, ...dirs.map((d) => `${REMOTE}/${d}`)].join(' ');
  run('ssh', [...SSH, HOST, `mkdir -p ${list}`]);
};

/** Ship a harness script's dependencies: lib/, the script, and the flags module. */
const shipHarnessFiles = (run, name) => {
  run('rsync', ['-a', ...shipRsync(), 'bench/remote/lib/', `${HOST}:${REMOTE}/lib/`]);
  run('rsync', ['-a', ...shipRsync(), `bench/remote/${name}`, `${HOST}:${REMOTE}/${name}`]);
  run('rsync', ['-a', ...shipRsync(), 'bench/remote/chrome-flags.mjs',
    `${HOST}:${REMOTE}/chrome-flags.mjs`]);
};

/** Run the shipped script; `cwd` runs it from ~/strand-bench, which the scripts
 * that write relative output directories require. */
const runRemoteScript = (run, name, args, { cwd = false, env = '', maxBuffer } = {}) => {
  const prefix = env ? `${env} ` : '';
  const cmd = `${prefix}node ${REMOTE}/${name}${args ? ` ${args}` : ''}`;
  const opts = maxBuffer ? { maxBuffer } : {};
  return run('ssh', [...SSH, HOST, lockCmd(cwd ? `cd ${REMOTE} && ${cmd}` : cmd)], opts);
};

const killRemoteScript = (run, name) => {
  try {
    run('ssh', [...SSH, HOST, `pkill -f 'strand-bench/${name}' || true`]);
  } catch {
    /* box down */
  }
};

const pullRemote = (run, remotePath, localPath) =>
  run('scp', ['-q', '-r', ...SSH, `${HOST}:${REMOTE}/${remotePath}`, localPath]);

/** Run bench/remote/gl_repro.mjs, parse its last stdout line, kill it, and pull
 * the shots dir back. Both the repro driver and the T1 bisect share this flow;
 * a failure kills the script and rethrows so the caller can report offline. */
const runGlReproOnce = (run, args, { remoteOut, localDir }) => {
  let out;
  try {
    const res = runRemoteScript(run, 'gl_repro.mjs', args, { cwd: true });
    out = JSON.parse(res.trim().split('\n').at(-1));
  } catch (e) {
    killRemoteScript(run, 'gl_repro.mjs');
    throw e;
  }
  killRemoteScript(run, 'gl_repro.mjs');
  pullRemote(run, remoteOut, localDir);
  return out;
};

const reportOffline = (label, error, extraLines) => {
  console.error(`3060 offline or ${label} failed:`, String(error.message).slice(0, 400));
  for (const line of extraLines) console.error(line);
  process.exit(2);
};

const writeJson = (relPath, value) => {
  fs.mkdirSync(path.dirname(path.join(ROOT, relPath)), { recursive: true });
  fs.writeFileSync(path.join(ROOT, relPath), JSON.stringify(value, null, 2));
};

/** Bind the transport helpers to one repo root and one command timeout. */
export function createRemote({ timeout = 360000, label = 'probe' } = {}) {
  const run = (cmd, args, opts = {}) =>
    execFileSync(cmd, args, { cwd: ROOT, encoding: 'utf8', timeout, ...opts });
  return {
    run,
    build: (skip) => buildDist(run, skip),
    ensureDirs: (dirs = []) => ensureRemoteDirs(run, dirs),
    shipDist: () =>
      run('rsync', ['-a', '--delete', ...shipRsync(), 'dist/', `${HOST}:${REMOTE}/dist/`]),
    /* -c (checksum): an A/B alternation swaps two dists whose index.html can be the
     * SAME SIZE with near-equal mtimes (equal-length content hashes), and rsync -a
     * then skips the swap - the stale index asked for deleted chunks (p1b5). */
    shipDistFrom: (dir) =>
      run('rsync', ['-a', '-c', '--delete', ...shipRsync(), path.join(dir, 'dist/'),
        `${HOST}:${REMOTE}/dist/`]),
    shipHarness: () =>
      run('rsync', ['-a', ...shipRsync(), 'bench/remote/lib/', `${HOST}:${REMOTE}/lib/`]),
    shipScript: (name) =>
      run('rsync', ['-a', ...shipRsync(), `bench/remote/${name}`, `${HOST}:${REMOTE}/${name}`]),
    shipChromeFlags: () =>
      run('rsync', ['-a', ...shipRsync(), 'bench/remote/chrome-flags.mjs',
        `${HOST}:${REMOTE}/chrome-flags.mjs`]),
    shipFiles: (name) => shipHarnessFiles(run, name),
    runScript: (name, args = '', opts = {}) => runRemoteScript(run, name, args, opts),
    killScript: (name) => killRemoteScript(run, name),
    pull: (remotePath, localPath) => pullRemote(run, remotePath, localPath),
    runGlRepro: (args, opts) => runGlReproOnce(run, args, opts),
    offline: (error, extraLines = []) => reportOffline(label, error, extraLines),
    outDir: (task) => {
      const date = new Date().toISOString().slice(0, 10);
      return { date, dir: `${date}_${task}`, remote: `shots/${date}_${task}` };
    },
    writeJson
  };
}
