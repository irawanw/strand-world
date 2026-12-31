/* glsl2tslExit.mjs - the single-exit rewrite for generated GLSL functions.
 * Purpose: turn early `return` statements into one exit so the TSL transpiler
 * never emits a value return inside an If() callback (three comments those out).
 * Inputs: a GLSL function body + its return type, or a flat source string.
 * Outputs: rewritten source; `complex` names the functions it could not rewrite.
 * Invariants: conditions are scanned with balanced parentheses, and struct
 * return types declared in the source are rewritten too. How to change safely:
 * keep the rewrite single-exit; add a case to glsl2tsl.test.mjs for any new shape. */
function matchBrace(src, open) {
  let d = 0;
  for (let i = open; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) return i; }
  return -1;
}
/** The LAST `if (COND)` whose closing paren ends the string, with a balanced
 * scan: a condition like `shoreInside(uv) <= 0.0` contains parentheses, which
 * the old [^)]* regex cut short (that is why shorePair kept early returns). */
function lastIfHead(before) {
  const at = before.lastIndexOf('if');
  if (at < 0) return null;
  const open = before.indexOf('(', at);
  if (open < 0) return null;
  let d = 0;
  for (let i = open; i < before.length; i++) {
    if (before[i] === '(') d++;
    else if (before[i] === ')' && --d === 0) {
      if (before.slice(i + 1).trim() !== '') return null;
      return { cond: before.slice(open + 1, i), prefix: before.slice(0, at) };
    }
  }
  return null;
}

/** `if (C) { return V; }` -> `if (C) return V;` with the same balanced scan. */
function collapseBracedIfReturns(body) {
  const re = /\bif\s*\(/g;
  let out = '', pos = 0, m;
  while ((m = re.exec(body))) {
    const open = m.index + m[0].length - 1;
    let d = 0, close = -1;
    for (let i = open; i < body.length; i++) {
      if (body[i] === '(') d++;
      else if (body[i] === ')' && --d === 0) { close = i; break; }
    }
    if (close < 0) break;
    const tail = body.slice(close + 1);
    const hit = /^\s*\{\s*return\s+([^;]+);\s*\}/.exec(tail);
    if (hit) {
      const end = close + 1 + hit[0].length;
      out += body.slice(pos, m.index) + body.slice(m.index, close + 1) + ` return ${hit[1]};`;
      pos = end;
      re.lastIndex = end;
    } else {
      re.lastIndex = close + 1;
    }
  }
  return out + body.slice(pos);
}

export function singleExitBody(type, body) {
  body = collapseBracedIfReturns(body);
  const r = `ggR_${type.replace(/\W/g, '')}`, re = /\breturn\s+([^;]+);/g;
  const hits = [...body.matchAll(re)];
  const last = hits[hits.length - 1];
  if (!last) return { body, changed: false };
  if (hits.length === 1) return { body: body.replace(/\breturn\s+([^;]+);/, `${r} = $1;`), changed: true };
  const first = hits[0], before = body.slice(0, first.index), after = body.slice(first.index + first[0].length);
  const head = lastIfHead(before);
  if (!head) return { body, changed: false, complex: true };
  const rest = singleExitBody(type, after);
  if (rest.complex) return { body, changed: false, complex: true };
  return { body: `${head.prefix}if (${head.cond}) { ${r} = ${first[1]}; } else { ${rest.body} }`,
    changed: true, r };
}
/** Apply the single-exit rewrite to every top-level function in a flat GLSL source. */
export function singleExitAll(src) {
  const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'else', 'return', 'struct']);
  const KNOWN = new Set(['float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'mat2', 'mat3', 'mat4']);
  // Struct-returning functions (e.g. shoreWaves -> Shore) must get the same
  // single-exit rewrite; a zero value `Shore()` is valid (no nested struct).
  for (const st of src.matchAll(/\bstruct\s+(\w+)/g)) KNOWN.add(st[1]);
  const zero = (t) => /^(vec|mat)[234]$/.test(t) ? `${t}( 0.0 )`
    : t === 'bool' ? 'false' : /^(float|int)$/.test(t) ? '0.0' : `${t}()`;
  const re = /(^|\n)([A-Za-z_]\w*)\s+(\w+)\s*\(([^)]*)\)\s*\{/g;
  let out = src, complex = [], changed = 0, m;
  while ((m = re.exec(out))) {
    if (KEYWORDS.has(m[2]) || !KNOWN.has(m[2])) continue;
    const open = re.lastIndex - 1;
    const close = matchBrace(out, open);
    if (close < 0) continue;
    const body = out.slice(open + 1, close);
    const hit = singleExitBody(m[2], body);
    if (hit.complex) { complex.push(m[3]); continue; }
    if (!hit.changed) continue;
    const r = `ggR_${m[2].replace(/\W/g, '')}`;
    const fixed = `\n${m[2]} ${r} = ${zero(m[2])};\n` + hit.body + `\nreturn ${r};\n`;
    out = out.slice(0, open + 1) + fixed + out.slice(close);
    changed++;
    re.lastIndex = open + 1 + fixed.length;
  }
  return { src: out, changed, complex };
}
