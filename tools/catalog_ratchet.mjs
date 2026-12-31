/* catalog_ratchet.mjs - SC1-S3's ratchet: a KIND NAME is catalog data, nowhere else.
 *
 * Purpose: the brief's A1 acceptance is "add a 16th ez-tree kind with ZERO code files
 *   changed - one catalog row - and it appears in the grove". That is only true as long as
 *   no code file names a kind. One `if (name === 'oak_medium')` anywhere outside the
 *   catalog and adding a row stops being enough, so this counts it.
 * Rule (per source file under src/, `src/catalog/` exempt - that folder IS the data):
 *   kindName - a word equal to a catalog row's id (`oak_medium`) or to its preset name
 *              lower-cased and underscored (`Ash Small` -> `ash_small`, `Bush 1` ->
 *              `bush 1` and `bush_1`). Tests COUNT: a test that names a kind is a file a
 *              new row would have to be added to, which is the same debt in a different
 *              place. Species words (pine, birch, palm) are `arch_check.mjs`'s `species`
 *              rule, not this one - this rule is about the NAMES the catalog owns.
 * Usage: node tools/catalog_ratchet.mjs [--report] [--update] [--init]
 *   --report  the count per file (the migration to-do list) - this is "report mode"
 *   --update  lower allowances after a migration step (never raises, never adds)
 *   --init    first run only: record everything as the baseline
 * How to change safely: the fix for a violation is never an exemption here - it is reading
 *   the row (`catalog/props/index.ts`: propById / propsInSlot) instead of naming a kind. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextBaseline, ratchetErrors } from './lib/ratchet.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(ROOT, 'tools/catalog_baseline.json');
const SRC = path.join(ROOT, 'src');
const CATALOG = 'catalog/';
const SKIP = /(^|\/)(third_party|node_modules|dist|wip)(\/|$)/;
const EXT = /\.(ts|glsl)$/;

/** Every name the catalog owns: each row's id, plus its preset name lower-cased, with the
 * space form and the underscore form (the JSON file is `ash_small`, the preset is
 * `Ash Small`, and code could reach for either). */
function catalogNames() {
  const dir = path.join(SRC, 'catalog/props');
  const names = new Set();
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of text.matchAll(/\bid:\s*'([^']+)'/g)) names.add(m[1].toLowerCase());
    for (const m of text.matchAll(/\bpreset:\s*'([^']+)'/g)) {
      const low = m[1].toLowerCase();
      names.add(low);
      names.add(low.replace(/\s+/g, '_'));
    }
  }
  return [...names].filter((n) => n.length > 3);
}

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (SKIP.test(p)) continue;
    if (e.isDirectory()) files(p, out);
    else if (EXT.test(e.name)) out.push(p);
  }
  return out;
}

function measure(file, text, names) {
  const rel = path.relative(SRC, file).split(path.sep).join('/');
  if (rel.startsWith(CATALOG)) return null;
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  let n = 0;
  for (const name of names) {
    const re = new RegExp(`(?<![\\w.-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi');
    n += (code.match(re) ?? []).length;
  }
  return n ? { kindName: n } : null;
}

function scan(names) {
  const now = {};
  for (const f of files(SRC)) {
    const v = measure(f, fs.readFileSync(f, 'utf8'), names);
    if (v) now[path.relative(ROOT, f).split(path.sep).join('/')] = v;
  }
  return now;
}

function readBase() {
  return fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
}

function totals(now) {
  let n = 0;
  for (const v of Object.values(now)) n += v.kindName;
  return n;
}

function main() {
  const args = process.argv.slice(2);
  const names = catalogNames();
  const now = scan(names);
  const base = readBase();
  if (args.includes('--init') || args.includes('--update') || args.includes('--adopt')) {
    const init = args.includes('--init');
    fs.writeFileSync(BASELINE, `${JSON.stringify(nextBaseline(now, base, { init, adopt: 'kindName' }), null, 1)}\n`);
    console.log(`catalog_ratchet: baseline ${init ? 'initialised' : 'updated'} - ${totals(now)} names in ${Object.keys(now).length} files`);
    return;
  }
  const errors = Object.keys(base).length ? ratchetErrors(now, base) : ['no baseline: run --init'];
  if (args.includes('--report')) {
    console.log(`kindName: ${totals(now)} names in ${Object.keys(now).length} files (the catalog owns ${names.length} names)`);
    for (const [f, v] of Object.entries(now).sort((a, b) => b[1].kindName - a[1].kindName).slice(0, 15))
      console.log(`  ${String(v.kindName).padStart(4)}  ${f}`);
    return;
  }
  if (errors.length) {
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  console.log(`catalog_ratchet: ok (${totals(now)} kind names outside the catalog, may only shrink)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
