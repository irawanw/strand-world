/* tools/prof/names.mjs - shared helpers for the tools/prof analysers.
 * Purpose: one place that loads a Chrome .cpuprofile and resolves a call frame to
 *   "fn src/file.ts:line" through the local dist/assets/*.map (minified names are useless).
 * Inputs: a profile path; call frames from it. Outputs: { prof, byId, parent, self } and nameOf().
 * How to change safely: the dist/ must be the build that ran; keep nameOf's string format,
 *   the analysers group and diff by it. */
import fs from 'node:fs';
import { SourceMapConsumer } from '../../node_modules/source-map-js/source-map.js';

const maps = new Map();
const cache = new Map();

export function nameOf(cf) {
  const key = `${cf.url}:${cf.lineNumber}:${cf.columnNumber}:${cf.functionName}`;
  if (cache.has(key)) return cache.get(key);
  const f = String(cf.url).split('/').pop();
  const mp = new URL(`../../dist/assets/${f}.map`, import.meta.url).pathname;
  let out = cf.functionName || '(native)';
  if (f && fs.existsSync(mp)) {
    if (!maps.has(mp)) maps.set(mp, new SourceMapConsumer(JSON.parse(fs.readFileSync(mp, 'utf8'))));
    const o = maps.get(mp).originalPositionFor({ line: cf.lineNumber + 1, column: cf.columnNumber });
    const src = String(o.source).replace(/.*node_modules\//, '').replace(/.*\/src\//, 'src/');
    out = `${o.name || cf.functionName || '?'} ${src}:${o.line}`;
  }
  cache.set(key, out);
  return out;
}

export function loadProfile(file) {
  const prof = JSON.parse(fs.readFileSync(file, 'utf8'));
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of prof.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const self = new Map();
  prof.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (prof.timeDeltas[i] ?? 0) / 1000));
  return { prof, byId, parent, self };
}
