/* strip_history_tags.mjs - remove who/when tags from code comments, keep the text.
 *
 * Purpose: docs/CODE_RULES.md section 5 - a comment says WHAT and WHY; WHO and
 *   WHEN ("planner 11-03", "G5c AMENDMENT 2", "g3v13", "(user, 10-31)") belong in
 *   git and TRACKER.md. This rewrites only text inside comments; code is never
 *   touched, so it cannot change behaviour.
 * Usage: node tools/strip_history_tags.mjs <file...> [--dry]
 *   --dry prints the changed comment lines instead of writing.
 * What it does, in order, on each comment line:
 *   1. drops parentheticals that are only attribution: "(planner 11-03, ...)",
 *      "(user 10-31: ...)", "(executor ...)", "(PV-b Q1)";
 *   2. drops leading step ids: "G5d §7.2:", "g3v14 D:", "POP-FIX:", "R1e form",
 *      "B1-fix4:", "NEAR-X2 (...):", "C1b", "WG2 FIX", ...;
 *   3. drops inline step ids that are left over, mid-sentence orphan ids of the
 *      families the checker counts (WG9, PM4, PX3, D1d, g3v15, A2x, C1-v2, ...)
 *      with a directly preceding preposition, ISO dates, and "the planner's";
 *   4. tidies doubled spaces, empty parentheses and dangling separators.
 * It does NOT rewrite narratives ("the first shot read as ..."): those need a
 *   human pass, and tools/structure_check.mjs only counts the tags.
 * How to change safely: run with --dry on a file and read the output; add a
 *   pattern to STEP below rather than special-casing a file. */
import fs from 'node:fs';

/** A step / review id, e.g. G5c-a2, g3v13, C1-v2, B1-fix4, PV-b2, WG2, R1e. */
const STEP =
  '(?:G5[a-e]?(?:-[A-Za-z0-9]+)*|G3v\\d+(?:-[A-Z])?|g3v\\d+[a-z]?|C1(?:-v2|[a-e])?|NEAR-X\\d|NEAR-OFF|POP-FIX|' +
  'B\\d(?:-fix\\d)?|R1[a-e]|R\\d|PV-[ab]\\d?|WG\\d|PX\\d|PW\\d[a-z]?|PO\\d|PF FIX \\d[a-z]?|PM\\d[a-z]?|PT\\d|' +
  'P\\d\\.\\d[a-z]?\\d?|' +
  'D1[a-e]?|D0|A2x|CPU\\d[a-z]?(?:-\\d)?|G\\d+[a-z]?|S\\d)';
/** What may follow a step id: a sub-item, an amendment, a section, a round. */
const SUFFIX =
  '(?:\\s+(?:AMENDMENT(?:\\s*\\d+)?|RULING|FIX|form|extras|budget(?: fix| trim)?|r\\d+(?:\\s*\\(rev\\))?|' +
  '[A-Z]\\d(?:-[A-Z])?|Q\\d|K\\d|M\\d|G\\d|C\\d(?:/C\\d)*|W\\d|[A-H](?=[\\s:,.)])|iter\\d))*(?:\\s*§[\\d.]+)?';
/** A step with its suffix, and "+"-joined runs of them ("g3v14 E + g3v17 budget"). */
const RUN = `${STEP}${SUFFIX}(?:\\s*\\+\\s*${STEP}${SUFFIX})*`;

const ATTRIB = /\s*\((?:[^()]*?\b(?:planner|user|executor)\b[^()]*|PV-b[^()]*|(?:G5|g3v|C1|B\d|R1)[^()]*)\)/g;
/** A parenthetical holding only step ids: "(PW5)", "(PW1 step 0)", "(T1-DEM)". */
const BARE = new RegExp(`\\s*\\((?:${RUN})(?:\\s+step\\s+\\d+)?(?:,\\s*(?:${RUN}))*\\)`, 'g');
const LEAD = new RegExp(`^(\\s*(?:/\\*\\*?|\\*|//)\\s*)(?:${RUN}\\s*[:.,]?\\s*)+`, '');
const INLINE = new RegExp(`\\s*\\b${RUN}\\s*:\\s*`, 'g');
/** The families structure_check's HISTORY counts, when they sit mid-sentence
 * as bare modifiers ("the PM2 probe", "arrives with WG9", "the D1d views").
 * A directly preceding preposition goes with them so no "in ." is left. */
const ORPHAN = new RegExp(
  '(?:\\b(?:with|in|until|after|before|by|from|on|at)\\s+' +
    '\\b(?:G5[a-e]?(?:-[a-z0-9]+)*|g3v\\d+[a-z]?|C1(?:-v2|[a-e])|NEAR-X\\d|A2x|' +
    'WG\\d|PX\\d|PW\\d[a-z]?|PM\\d[a-z]?|PF FIX \\d[a-z]?|D1[a-e]?|D0)\\b(?:\x27s)?' +
    '(?=\\s*[).,;]|\\s+\\(|$))?' +
    '\\b(?:G5[a-e]?(?:-[a-z0-9]+)*|g3v\\d+[a-z]?|C1(?:-v2|[a-e])|NEAR-X\\d|A2x|' +
    'WG\\d|PX\\d|PW\\d[a-z]?|PM\\d[a-z]?|PF FIX \\d[a-z]?|D1[a-e]?|D0)\\b(?:\x27s)?',
  'g'
);
/** "measured 2026-11-01," / "proven on 2026-10-28" - verb and all. */
const DATELEAD = /\b(?:measured|proven|verified|checked|reviewed)\s+(?:on\s+)?20\d\d-\d\d-\d\d\b\s*,?\s*/gi;
const DATE = /\b20\d\d-\d\d-\d\d\b\s*,?\s*/g;
/** "the planner's gate", "Planner PM4 takeover" - attribution without a date. */
const PLANNER = /\b(?:[Tt]he\s+)?[Pp]lanner(?:'s)?\s+(?=[A-Za-z])/g;
const STAMP = /\b(?:planner|user|executor)(?:'s)?,?\s+\d{1,2}-\d{2}(?:\s+\d{1,2}:\d{2})?\b/gi;

/** Is this line (part of) a comment? Tracks block comments across lines. */
function commentSpan(line, inBlock) {
  if (inBlock) {
    const end = line.indexOf('*/');
    return { start: 0, inBlock: end < 0 };
  }
  const bc = line.indexOf('/*');
  const lc = line.indexOf('//');
  const start = [bc, lc].filter((i) => i >= 0).sort((a, b) => a - b)[0];
  if (start === undefined) return { start: -1, inBlock: false };
  const opensBlock = start === bc && line.indexOf('*/', bc + 2) < 0;
  return { start, inBlock: opensBlock };
}

/** Removal marker: every removed tag leaves one, and ONLY the text around
 * markers is tidied - aligned columns, `()` in `step()` and the rest of the
 * comment are never touched. */
const M = '\u0000';

function cleanComment(c) {
  // T1-DEM is a name for "the surveyed elevation window", not only a step id
  let t = c.replace(/\s*\(T1-DEM\)/g, M).replace(/T1-DEM/g, 'the DEM');
  t = t.replace(ATTRIB, M).replace(BARE, M).replace(STAMP, M);
  t = t.replace(LEAD, `$1${M}`);
  t = t.replace(INLINE, M);
  t = t.replace(DATELEAD, M).replace(DATE, M).replace(PLANNER, M).replace(ORPHAN, M);
  if (!t.includes(M)) return t;
  t = t.replace(new RegExp(`\\(\\s*${M}+\\s*,\\s*`, 'g'), '(');
  t = t.replace(new RegExp(`\\(\\s*${M}+\\s*\\)`, 'g'), M);
  t = t.replace(new RegExp(`^(\\s*(?:/\\*\\*?|\\*|//))\\s*${M}+[ \\t]*[:,;]?[ \\t]*`), '$1 ');
  t = t.replace(new RegExp(`[ \\t]*${M}+[ \\t]*(?=[,.;:)])`, 'g'), '');
  t = t.replace(new RegExp(`[ \\t]*${M}+[ \\t]*$`), '');
  t = t.replace(new RegExp(`${M}+\\s*/|/\\s*${M}+`, 'g'), M);
  t = t.replace(new RegExp(`\\(\\s+${M}+`, 'g'), `(${M}`);
  t = t.replace(new RegExp(`[ \\t]*${M}+[ \\t]*`, 'g'), ' ');
  t = t.replace(/\(\s+/g, '(');
  return t;
}

const files = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dry = process.argv.includes('--dry');
for (const f of files) {
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  let inBlock = false;
  let changed = 0;
  const out = lines.map((line) => {
    const span = commentSpan(line, inBlock);
    inBlock = span.inBlock;
    if (span.start < 0) return line;
    const code = line.slice(0, span.start);
    const comment = line.slice(span.start);
    const indent = code === '' ? comment.match(/^\s*/)[0] : '';
    let cleaned = indent + cleanComment(comment.slice(indent.length));
    // a trailing `//` left empty after code is dropped with its space
    if (code.trim() !== '' && /^\/\/\s*$/.test(cleaned)) cleaned = '';
    if (cleaned === comment) return line;
    changed++;
    if (dry) console.log(`${f}:\n  - ${line.trim()}\n  + ${(code + cleaned).trim()}`);
    return cleaned === '' ? code.replace(/\s+$/, '') : code + cleaned;
  });
  if (!dry && changed) fs.writeFileSync(f, out.join('\n'));
  console.error(`${f}: ${changed} comment line(s) ${dry ? 'would change' : 'changed'}`);
}
