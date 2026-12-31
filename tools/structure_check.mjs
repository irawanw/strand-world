/* structure_check.mjs - enforces the code-structure rules (docs/CODE_RULES.md).
 *
 * Purpose: make "no giant file, no giant function, no history comments" a
 *   failing check, not a hope. Runs in `npm run check`.
 * Rules checked (limits in LIMITS below; rule 4 = duplicateBlocks):
 *   1. file length   - every .ts/.mjs/.glsl source under src/, tools/, bench/remote/
 *   2. function length - TS/JS functions, methods and arrow bodies (via the
 *      TypeScript parser) and GLSL functions (brace scan), `main()` included
 *   Rules 1 and 2 count CODE lines only: a line that holds nothing but a comment
 *   is free (comments carry the why and the maths; they never cost size budget).
 *   Blank lines and lines with code plus a trailing comment still count.
 *   5. long lines   - a code line over LIMITS.lineChars characters (comments
 *      stripped) is counted (`longLines`): cramming statements onto one line is
 *      not a way to pass the length limits
 *   6. suppressions - eslint-disable, @ts-ignore, @ts-nocheck, @ts-expect-error and
 *      `any` casts are counted (`suppress`): a rule is fixed, never silenced
 *   WGSL (.wgsl) is measured like GLSL: file length + every `fn` body.
 *   3. history tags in comments - "planner 11-03", "(G5c)", "g3v13" say WHO and
 *      WHEN; that belongs in git and docs/, the comment must say WHAT and WHY
 * The ratchet: tools/structure_baseline.json lists today's violations (file ->
 *   measured number). An entry may only shrink. A NEW violation, or a listed one
 *   that grew, fails the check. Run with --update after a refactor step to
 *   rewrite the baseline (it refuses to add entries: new code must comply).
 * Usage: node tools/structure_check.mjs [--update] [--report]
 *   --report prints every violation, worst first (the refactor to-do list).
 * How to change safely: limits are deliberately one table; loosening one needs
 *   the planner's OK and a note in docs/CODE_RULES.md. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { nextBaseline, ratchetErrors } from './lib/ratchet.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(ROOT, 'tools/structure_baseline.json');

export const LIMITS = {
  /** source file, lines (tests and data tables get the larger cap) */
  fileLines: 400,
  testFileLines: 700,
  /** one function / method / GLSL function, lines including its braces */
  fnLines: 100,
  testFnLines: 200,
  /** one code line, characters after comments are stripped */
  lineChars: 160
};
const ROOTS = ['src', 'tools', 'bench/remote'];
const SKIP = /(^|\/)(third_party|node_modules|dist|wip)(\/|$)/;
const EXT = /\.(ts|mjs|glsl|wgsl)$/;
/** WHO/WHEN tags: planner/date stamps, task ids like G5c, G6, g3v13, C1-v2 S4, PX2.
 * The `G\d+` form is open-ended so a new G-series task id cannot slip through
 * unflagged (the G5-only pattern missed every G6 comment, planner 11-04). */
const HISTORY = [
  /\bplanner\b[^\n]{0,12}\b1[01]-\d\d\b/i,
  /\b20\d\d-\d\d-\d\d\b/,
  /\b(user|planner),? 1[01]-\d\d\b/i,
  /\bg3v\d+\b/,
  /\bG\d+[a-e]?(-[a-z0-9]+)?\b/,
  /\bC1(-v2|[a-e])\b/,
  /\b(NEAR-X\d|A2x|WG\d|PX\d|PW\d|PF FIX|PM\d|D1[a-e]?|D0)\b/
];

function walk(dir, out) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (SKIP.test(rel)) continue;
    if (e.isDirectory()) walk(rel, out);
    else if (EXT.test(e.name)) out.push(rel);
  }
  return out;
}

const isTest = (f) => /\.test\.(ts|mjs)$/.test(f);

/** Comment spans [start, end) of a TS/JS file, from the parser's own trivia
 * scan (so `//` inside strings, regexes and templates is never mistaken). */
function tsCommentSpans(sf, text) {
  const spans = [];
  const add = (rs) => rs && rs.forEach((r) => spans.push([r.pos, r.end]));
  const visit = (node) => {
    const kids = node.getChildren(sf);
    if (!kids.length) {
      add(ts.getLeadingCommentRanges(text, node.getFullStart()));
      add(ts.getTrailingCommentRanges(text, node.getEnd()));
    }
    kids.forEach(visit);
  };
  visit(sf);
  return spans;
}

/** GLSL comment spans (GLSL has no strings, so a regex is exact). */
function glslCommentSpans(text) {
  const spans = [];
  for (const m of text.matchAll(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g)) spans.push([m.index, m.index + m[0].length]);
  return spans;
}

/** Per line (0-based): 1 if it counts toward a length limit, 0 if it holds
 * only comment text. Blank lines count, so spacing is not a loophole. */
function countedLines(text, spans) {
  const orig = text.split('\n');
  return blankComments(text, spans).split('\n').map((l, i) => (l.trim() === '' && orig[i].trim() !== '' ? 0 : 1));
}
const sumLines = (counted, a, b) => counted.slice(a, b + 1).reduce((s, x) => s + x, 0);

/** Functions of a TS/JS file: [{ name, lines }] (code lines, see countedLines),
 * plus the file's counted-line mask. */
function tsFunctions(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const counted = countedLines(text, tsCommentSpans(sf, text));
  const out = [];
  const visit = (node) => {
    if (ts.isFunctionLike(node) && node.body) {
      const a = sf.getLineAndCharacterOfPosition(node.getStart()).line;
      const b = sf.getLineAndCharacterOfPosition(node.getEnd()).line;
      const name = node.name?.getText?.() ?? `<anon@${a + 1}>`;
      out.push({ name, lines: sumLines(counted, a, b) });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { fns: out, counted };
}

/** Functions by brace scan: a top-level `{` after a header line that `header`
 * matches (group 1 = the name). GLSL and WGSL have no strings, so this is exact. */
function braceFunctions(text, header) {
  const counted = countedLines(text, glslCommentSpans(text));
  const out = [];
  const lines = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).split('\n');
  let depth = 0;
  let start = -1;
  let name = '';
  lines.forEach((raw, i) => {
    const line = raw.replace(/\/\/.*$/, '');
    const m = depth === 0 && start < 0 && header(line);
    if (m) {
      name = m;
      start = i;
    }
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0 && start >= 0) {
          out.push({ name, lines: sumLines(counted, start, i) });
          start = -1;
        }
      }
    }
  });
  return { fns: out, counted };
}
const GLSL_SKIP = /^\s*(uniform|varying|attribute|in|out|const|layout|precision|#)/;
/** GLSL: `type name(` (declarations such as uniforms are not functions). */
const glslHeader = (l) => !GLSL_SKIP.test(l) && l.match(/^\s*[A-Za-z_][\w]*\s+([A-Za-z_]\w*)\s*\(/)?.[1];
/** WGSL: `fn name(` (attributes like @compute @workgroup_size(64) may precede it). */
const wgslHeader = (l) => l.match(/(?:^|\s|\))fn\s+([A-Za-z_]\w*)\s*\(/)?.[1];

/** `text` with every comment span blanked (newlines kept, so lines still line up). */
function blankComments(text, spans) {
  const masked = text.split('');
  for (const [a, b] of spans) for (let i = a; i < b; i++) if (masked[i] !== '\n') masked[i] = ' ';
  return masked.join('');
}

/** Code lines longer than LIMITS.lineChars once comments are blanked out. */
const longLineCount = (code) => code.split('\n').filter((l) => l.trimEnd().length > LIMITS.lineChars).length;

/** Silenced checks: lint/type suppression directives (they live in comments) and
 * `any` casts (TS code only, so the English word "any" in a comment is not one). */
const DIRECTIVE = /eslint-disable|@ts-ignore|@ts-nocheck|@ts-expect-error/;
const ANY_CAST = /\bas any\b|:\s*any\b|<any>/;
const suppressCount = (text, code, isTs) =>
  text.split('\n').filter((l) => DIRECTIVE.test(l)).length +
  (isTs ? code.split('\n').filter((l) => ANY_CAST.test(l)).length : 0);

/** Comment text only (block + line comments), for the history-tag rule. */
function commentLines(text) {
  const out = [];
  text.split('\n').forEach((l, i) => {
    const c = l.match(/(\/\/.*|\/\*.*|^\s*\*.*)$/);
    if (c) out.push({ line: i + 1, text: c[0] });
  });
  return out;
}

function measure(file) {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const test = isTest(file);
  const kind = file.endsWith('.glsl') ? 'glsl' : file.endsWith('.wgsl') ? 'wgsl' : 'ts';
  const { fns, counted } = kind === 'ts' ? tsFunctions(file, text) : braceFunctions(text, kind === 'glsl' ? glslHeader : wgslHeader);
  const spans = kind === 'ts' ? tsCommentSpans(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), text) : glslCommentSpans(text);
  const lines = counted.reduce((s, x) => s + x, 0);
  const fnCap = test ? LIMITS.testFnLines : LIMITS.fnLines;
  const longFns = fns.filter((f) => f.lines > fnCap);
  const history = commentLines(text).filter((c) => HISTORY.some((re) => re.test(c.text))).length;
  const v = {};
  if (lines > (test ? LIMITS.testFileLines : LIMITS.fileLines)) v.fileLines = lines;
  if (longFns.length) v.longestFn = Math.max(...longFns.map((f) => f.lines));
  if (longFns.length) v.longFns = longFns.length;
  if (!/^tools\/(structure_check|strip_history_tags)/.test(file) && history) v.historyTags = history;
  const code = blankComments(text, spans);
  const longLines = longLineCount(code);
  if (longLines) v.longLines = longLines;
  const suppress = /^tools\/(structure_check|lint_ratchet)/.test(file) ? 0 : suppressCount(text, code, kind === 'ts');
  if (suppress) v.suppress = suppress;
  return { v, longFns };
}

/* Rule 4, duplicate code: every run of DUP_WINDOW consecutive non-trivial code
 * lines (comments, blanks, braces and imports dropped, whitespace collapsed)
 * that also appears somewhere else - in this file or another - is a duplicate
 * block. Shared logic belongs in one function or base class. Counted per file
 * (`dupBlocks`), ratcheted like the other rules. */
const DUP_WINDOW = 6;
function codeLines(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((l) => l.replace(/\/\/.*$/, '').replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 3 && !/^(import |export \*|[{}()[\];,]+$|return;?$|break;$|else ?\{?$)/.test(l))
    // config data rows (`key: 0.5,`, `key: [1, 2],`) repeat by nature, not by copy-paste
    .filter((l) => !/^['\w.]+: (?:-?[\d.e]+|\[[-\d., e]*\]|true|false|'[^']*'),?$/.test(l));
}
function duplicateBlocks(files) {
  const seen = new Map(); // window text -> number of places
  const perFile = new Map();
  for (const f of files) {
    if (isTest(f)) continue;
    const ls = codeLines(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    const wins = [];
    for (let i = 0; i + DUP_WINDOW <= ls.length; i++) wins.push(ls.slice(i, i + DUP_WINDOW).join('\n'));
    perFile.set(f, wins);
    for (const w of wins) seen.set(w, (seen.get(w) ?? 0) + 1);
  }
  const out = {};
  for (const [f, wins] of perFile) {
    const n = wins.filter((w) => seen.get(w) > 1).length;
    if (n) out[f] = n;
  }
  return out;
}

const files = ROOTS.flatMap((r) => (fs.existsSync(path.join(ROOT, r)) ? walk(r, []) : []));
const now = {};
const detail = {};
for (const f of files) {
  const { v, longFns } = measure(f);
  if (Object.keys(v).length) now[f] = v;
  detail[f] = longFns;
}
for (const [f, n] of Object.entries(duplicateBlocks(files))) (now[f] ??= {}).dupBlocks = n;
const base = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : {};
const errors = ratchetErrors(now, base);

if (process.argv.includes('--report')) {
  const rows = Object.entries(now).sort((a, b) => (b[1].fileLines ?? 0) - (a[1].fileLines ?? 0));
  for (const [f, v] of rows) {
    const fns = detail[f].map((x) => `${x.name}:${x.lines}`).join(' ');
    console.log(`${f}  ${JSON.stringify(v)}  ${fns}`);
  }
  console.log(`${rows.length} files with violations`);
}
if (process.argv.includes('--update')) {
  // only ever LOWER an allowance; --init (first run only) records everything,
  // --adopt <rule> records one NEW rule's current counts once
  const ai = process.argv.indexOf('--adopt');
  const next = nextBaseline(now, base, {
    init: process.argv.includes('--init'),
    adopt: ai >= 0 ? process.argv[ai + 1] : ''
  });
  fs.writeFileSync(BASELINE, `${JSON.stringify(next, null, 1)}\n`);
  console.log(`baseline: ${Object.keys(next).length} files still grandfathered`);
}
if (errors.length && !process.argv.includes('--update')) {
  console.error(`structure_check: ${errors.length} violation(s) (rules: docs/CODE_RULES.md)`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
if (!process.argv.includes('--report')) {
  console.log(`structure_check: ok (${Object.keys(base).length} files grandfathered, must shrink)`);
}
