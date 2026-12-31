/* arch_check.mjs - the scale-architecture ratchet (docs/SCALE_ARCHITECTURE.md 1 + 4.4).
 *
 * Purpose: turn "a fix in one place breaks another place" into counted, shrinking
 *   numbers. Each rule counts one structural debt per file. Today's counts are the
 *   baseline (tools/arch_baseline.json); a count may only go DOWN. A new file with a
 *   violation, or a count that grew, fails `npm run check`.
 * Rules (per source file under src/, tests excluded):
 *   realOn     - calls of realOn(): realism as code branches (plan 4.7: realism must be
 *                values only). The definition in config/realism.ts is not counted.
 *   ringsCopy  - literal copies of detailRings marked `= detailRings ringsFor(..)`
 *                (plan A2 / LOD_AUDIT 0: the page runs copies, not the source).
 *   distLit    - a distance written as a number outside src/lod/: a TS property whose
 *                name says LOD distance (far/near/fade/cull/range/ring/dist/reach/
 *                cutoff/lod/evict/draw/grow/reveal ... ending in M) set to a
 *                numeric literal, or a GLSL smoothstep(<num>, <num>, <distance>).
 *                Heuristic by design: it finds the known shapes, not every number.
 *   species    - a species name in code (plan A1: a kind is catalog DATA). Counted
 *                outside src/catalog/ (which does not exist yet).
 *   crossFamily - an import / #include from one family's folders into another's
 *                (plan 4.4 import boundaries). Families = the folders in FAMILIES.
 * Usage: node tools/arch_check.mjs [--report] [--update] [--init]
 *   --report  per-rule totals and the worst files (the migration to-do list)
 *   --update  lower allowances after a migration step (never raises, never adds)
 *   --init    first run only: record everything as the baseline
 * How to change safely: a rule may be tightened at any time; loosening one (or a new
 *   exemption) is a design change for the user (plan 4.4). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nextBaseline, ratchetErrors } from './lib/ratchet.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(ROOT, 'tools/arch_baseline.json');
const SKIP = /(^|\/)(third_party|node_modules|dist|wip)(\/|$)/;
const EXT = /\.(ts|glsl)$/;

/** Family = how a thing is drawn (plan 4.2). Paths are prefixes under src/. */
export const FAMILIES = {
  blades: ['render/grass/', 'shaders/grass/', 'shaders/grass', 'config/grass/'],
  plants: ['render/veg/', 'shaders/forb/', 'shaders/forb'],
  props: ['render/scatter/', 'shaders/scatter', 'shaders/tree', 'shaders/bush', 'shaders/impostor'],
  ground: ['render/terrain/', 'shaders/ground/', 'shaders/terrain'],
  water: ['render/water/']
};
const SPECIES = /\b(daisy|daisies|dandelions?|popp(y|ies)|yarrows?|clovers?|palms?|pines?|birch(es)?|oaks?|willows?|spruces?)\b/gi;
const LOD_WORD = '(?:far|near|fade|cull|range|ring|dist|reach|cutoff|lod|evict|draw|grow|reveal)';
const TS_DIST = new RegExp(`\\b\\w*${LOD_WORD}\\w*M\\s*:\\s*-?\\d`, 'gi');
const GLSL_DIST = /smoothstep\(\s*-?[\d.]+\s*,\s*-?[\d.]+\s*,\s*[\w.]*\b(d|dist\w*|\w*Dist\w*|camD\w*|range\w*|\w*viewZ|depth\w*|vDepth)\)/g;

function walk(dir, out) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (SKIP.test(rel)) continue;
    if (e.isDirectory()) walk(rel, out);
    else if (EXT.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** The family a src-relative path belongs to, or '' (shared / app / world). */
export function familyOf(srcRel) {
  for (const [fam, prefixes] of Object.entries(FAMILIES)) {
    if (prefixes.some((p) => srcRel.startsWith(p))) return fam;
  }
  return '';
}

/** src-relative targets of every import / #include in a file. */
function importTargets(file, text) {
  const dir = path.dirname(file);
  const out = [];
  for (const m of text.matchAll(/^\s*(?:import|export)[^'"]*from\s*['"](\.[^'"]+)['"]/gm)) {
    out.push(path.relative('src', path.normalize(path.join(dir, m[1]))));
  }
  for (const m of text.matchAll(/^\s*import\s*['"](\.[^'"]+)['"]/gm)) {
    out.push(path.relative('src', path.normalize(path.join(dir, m[1]))));
  }
  for (const m of text.matchAll(/^\s*#include\s+"([^"]+)"/gm)) out.push(`shaders/${m[1]}`);
  return out;
}

const count = (text, re) => (text.match(re) ?? []).length;

export function measure(file, text) {
  const rel = path.relative('src', file);
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const v = {};
  const real = rel === 'config/realism.ts' ? 0 : count(code, /\brealOn\(/g);
  if (real) v.realOn = real;
  const rings = count(text, /=\s*detailRings ringsFor\(/g);
  if (rings) v.ringsCopy = rings;
  if (!rel.startsWith('lod/')) {
    const d = file.endsWith('.glsl') ? count(code, GLSL_DIST) : count(code, TS_DIST);
    if (d) v.distLit = d;
  }
  if (!rel.startsWith('catalog/')) {
    const s = count(code, SPECIES);
    if (s) v.species = s;
  }
  const fam = familyOf(rel);
  if (fam) {
    const cross = importTargets(file, text).filter((t) => {
      const g = familyOf(t);
      return g && g !== fam;
    }).length;
    if (cross) v.crossFamily = cross;
  }
  return v;
}

function main() {
  const files = walk('src', []).map((f) => f);
  const now = {};
  for (const f of files) {
    const v = measure(f, fs.readFileSync(path.join(ROOT, f), 'utf8'));
    if (Object.keys(v).length) now[f] = v;
  }
  const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
  const errors = ratchetErrors(now, base);
  const argv = process.argv;
  if (argv.includes('--report')) report(now);
  if (argv.includes('--update') || argv.includes('--init')) {
    const next = nextBaseline(now, base, { init: argv.includes('--init') });
    fs.writeFileSync(BASELINE, `${JSON.stringify(next, null, 1)}\n`);
    console.log(`arch baseline: ${JSON.stringify(totals(next))}`);
    return;
  }
  if (errors.length) {
    console.error(`arch_check: ${errors.length} violation(s) (docs/SCALE_ARCHITECTURE.md 4.4)`);
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  console.log(`arch_check: ok ${JSON.stringify(totals(now))} (may only shrink)`);
}

function totals(map) {
  const t = {};
  for (const v of Object.values(map)) for (const [k, n] of Object.entries(v)) t[k] = (t[k] ?? 0) + n;
  return t;
}

function report(now) {
  console.log(`totals ${JSON.stringify(totals(now))}`);
  for (const rule of ['realOn', 'ringsCopy', 'distLit', 'species', 'crossFamily']) {
    const rows = Object.entries(now).filter(([, v]) => v[rule]).sort((a, b) => b[1][rule] - a[1][rule]);
    console.log(`\n${rule}: ${rows.length} files`);
    for (const [f, v] of rows.slice(0, 12)) console.log(`  ${String(v[rule]).padStart(4)}  ${f}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
