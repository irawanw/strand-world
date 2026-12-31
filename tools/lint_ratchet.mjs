/* lint_ratchet.mjs - TypeScript and ESLint errors as a shrink-only ratchet.
 *
 * Purpose: `tsc --noEmit` and `eslint .` used to fail on old debt, so a failing run
 *   meant nothing and new errors slipped in unseen. This counts errors per file
 *   (`tsc` = TypeScript errors, `es:<rule>` = ESLint errors of that rule) and
 *   compares them with tools/lint_baseline.json, the same way structure_check.mjs
 *   does: a count may only go DOWN; a new file, rule or a grown count fails.
 * Usage: node tools/lint_ratchet.mjs [--update] [--init] [--report]
 *   --update  lower allowances after a cleanup (never raises, never adds)
 *   --init    first run only: record today's errors as the baseline
 *   --report  every counted file, worst first
 * How to change safely: the baseline is planner-owned. A commit that raises or adds
 *   an allowance is rejected by the planner's guard (~/bin/strand-guard). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nextBaseline, ratchetErrors } from './lib/ratchet.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(ROOT, 'tools/lint_baseline.json');
const BIN = path.join(ROOT, 'node_modules/.bin');

/** Run a tool from node_modules/.bin; returns its stdout (exit code is ignored). */
function run(tool, args) {
  const r = spawnSync(path.join(BIN, tool), args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.error) throw r.error;
  return r.stdout;
}

/** file -> { tsc: n } from `tsc --noEmit --pretty false` lines `path(l,c): error TS..`. */
function tscCounts(now) {
  for (const m of run('tsc', ['--noEmit', '--pretty', 'false']).matchAll(/^(.+?)\(\d+,\d+\): error TS/gm)) {
    const f = path.relative(ROOT, path.resolve(ROOT, m[1]));
    (now[f] ??= {}).tsc = (now[f].tsc ?? 0) + 1;
  }
}

/** Tracked files (git ls-files), or null outside a git checkout (the guard's clean
 * export holds tracked files only). Untracked build output and probes never count. */
function trackedFiles() {
  const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  // only when ROOT is itself the checkout root: a parent repo (e.g. a git home dir) must
  // not decide which of these files count
  const top = git(['rev-parse', '--show-toplevel']);
  if (top.status !== 0 || path.resolve(top.stdout.trim()) !== fs.realpathSync(ROOT)) return null;
  const r = git(['ls-files']);
  return r.status === 0 ? new Set(r.stdout.split('\n')) : null;
}

/** file -> { 'es:<rule>': n } from `eslint -f json` (errors only, warnings are free). */
function eslintCounts(now) {
  const tracked = trackedFiles();
  for (const r of JSON.parse(run('eslint', ['.', '-f', 'json']) || '[]')) {
    if (tracked && !tracked.has(path.relative(ROOT, r.filePath))) continue;
    for (const m of r.messages) {
      if (m.severity !== 2) continue;
      const f = path.relative(ROOT, r.filePath);
      const k = `es:${m.ruleId ?? 'parse'}`;
      (now[f] ??= {})[k] = (now[f][k] ?? 0) + 1;
    }
  }
}

const now = {};
tscCounts(now);
eslintCounts(now);
const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
const errors = ratchetErrors(now, base);

if (process.argv.includes('--report')) {
  const total = (v) => Object.values(v).reduce((s, n) => s + n, 0);
  const rows = Object.entries(now).sort((a, b) => total(b[1]) - total(a[1]));
  for (const [f, v] of rows) console.log(`${f}  ${JSON.stringify(v)}`);
}
if (process.argv.includes('--update')) {
  const next = nextBaseline(now, base, { init: process.argv.includes('--init') });
  fs.writeFileSync(BASELINE, `${JSON.stringify(next, null, 1)}\n`);
  console.log(`lint baseline: ${Object.keys(next).length} files still grandfathered`);
} else if (errors.length) {
  console.error(`lint_ratchet: ${errors.length} new error(s) (tsc / eslint)`);
  for (const e of errors) console.error(`  ${e}`);
  console.error('  details: npx tsc --noEmit  |  npx eslint <file>');
  process.exit(1);
} else {
  console.log(`lint_ratchet: ok (${Object.keys(base).length} files grandfathered, must shrink)`);
}
