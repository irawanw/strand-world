/* glsl2tsl.mjs - W0: generate TSL function libraries from the WebGL GLSL chunks.
 * Purpose: the WebGPU port must not hand-type shader maths (CODE_RULES 4b: one function,
 * one implementation). This tool resolves the SAME #include tree as glslIncludes.ts /
 * glsl_check.mjs, expands the material's REAL defines with a small GLSL preprocessor,
 * strips void main(), and runs three r186's GLSLDecoder -> Transpiler -> TSLEncoder on
 * the declarations that remain.
 * Inputs: `node tools/glsl2tsl.mjs grass` (materials: grass, water, scatter).
 * Outputs: src/render/<system>/tsl/<name>.gen.ts with a GENERATED header.
 * Invariants: no world maths is edited here; re-run the tool after a .glsl change.
 * Hand-written main() glue lives in <system>MaterialTsl.ts, never in the .gen.ts.
 */
import { readFileSync } from 'node:fs';
import { stripShadowChain, applyVegShadowTsl } from './vegShadowGen.mjs';
import path from 'node:path';
import GLSLDecoder from 'three/examples/jsm/transpiler/GLSLDecoder.js';
import Linker from 'three/examples/jsm/transpiler/Linker.js';
import TSLEncoder from 'three/examples/jsm/transpiler/TSLEncoder.js';
import { generatePair, generatePairMain, headPairFor } from './glsl2tslPair.mjs';
import { singleExitAll, singleExitBody } from './glsl2tslExit.mjs';

export { singleExitAll, singleExitBody };
import { applyForbFix } from './forbTslFix.mjs';
/** TSL structs expose members via `.get('name')`, but TSLEncoder emits plain JS
 * properties (`.name`), which are undefined at build time. Swizzles stay as properties. */
const SWIZZLE = /^[xyzw]{1,4}$|^[rgba]{1,4}$|^[stpq]{1,4}$/;
class StructAwareEncoder extends TSLEncoder {
  constructor(members = new Map()) { super(); this.members = members; }
  emitExpression(node, output = null) {
    if (node.isAccessor && typeof node.property === 'string' && node.property.includes('.')) {
      const parts = node.property.split('.');
      let code = parts[0];
      for (let i = 1; i < parts.length; i++) {
        const p = parts[i];
        const member = i === 1 && (this.members.get(parts[0])?.has(p) || !SWIZZLE.test(p));
        code += member ? `.get( '${p}' )` : `.${p}`;
      }
      return code;
    }
    if (node.isAccessorElements && node.elements.length &&
        node.elements.every((e) => e.isStaticElement)) {
      let code = this.emitExpression(node.object);
      for (const element of node.elements) {
        const name = this.emitExpression(element.value);
        code += !this.members.get(node.object?.property ?? '')?.has(name) && SWIZZLE.test(name)
          ? `.${name}` : `.get( '${name}' )`;
      }
      return code;
    }
    return super.emitExpression(node, output);
  }
}
const ROOT = path.join(import.meta.dirname, '..'), SHADERS = path.join(ROOT, 'src/shaders');
/** glslIncludes.ts's resolver, fs-backed and recursive with a once-guard. */
export function resolveGlsl(src, seen = new Set()) {
  return src
    .replace(/#include(?!\s*")/g, '//include')
    .replace(/#include "([^"]+)"/g, (_m, name) => {
      if (seen.has(name)) return ''; seen.add(name);
      return resolveGlsl(readFileSync(path.join(SHADERS, name), 'utf8'), seen);
    });
}
/** Small GLSL preprocessor: the defines the real ShaderMaterial passes at boot.
 * Handles #define, #ifdef/#ifndef, #if defined(X), #if X > N (and ==/!=/</<=/>=),
 * #elif, #else, #endif. Unknown directives are dropped (precision, version, extension).
 */
/** Expand `1.8E14` / `10E-18` into plain decimal literals. GLSLDecoder drops
 * exponent digits (`E14` -> `E`) and mis-parses negative exponents as subtraction. */
function expandExps(line) {
  return line.replace(/(?<![\w.])([+-]?\d*\.?\d+)[Ee]([+-]?\d{1,3})\b/g, (m, mant, expS) => {
    const neg = mant.startsWith('-'), body = mant.replace(/^[+-]/, ''), dot = body.indexOf('.');
    const digits = body.replace('.', ''), point = (dot < 0 ? digits.length : dot) + Number(expS);
    let out;
    if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
    else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length) + '.0';
    else out = digits.slice(0, point) + '.' + digits.slice(point);
    return (neg ? '-' : '') + out;
  });
}
export function preprocess(src, defines = {}) {
  const d = { ...defines };
  const value = (n) => (n in d ? (d[n] === '' || d[n] === undefined ? 1 : Number(d[n]) || d[n]) : 0);
  const evalExpr = (e) => {
    const expanded = e.trim()
      .replace(/defined\s*\(?\s*(\w+)\s*\)?/g, (_m, n) => (n in d ? '1' : '0'))
      .replace(/\b(\w+)\b/g, (m) => m === 'true' ? '1' : m === 'false' ? '0' : String(value(m)));
    if (!/^[\d\s()!&|=<>+\-*/%.]+$/.test(expanded))
      throw new Error(`preprocess: unsupported #if expr "${e}" -> "${expanded}"`);
    return Boolean(Function(`"use strict"; return (${expanded});`)());
  };
  const out = [];
  const stack = []; // {parent, taken, active}
  for (const line of src.split('\n')) {
    const t = line.trim();
    let m;
    if ((m = t.match(/^#define\s+(\w+)(?:\s+(.*))?$/))) {
      if (stack.every((s) => s.active)) d[m[1]] = m[2] ?? '';
      continue;
    }
    if ((m = t.match(/^#ifdef\s+(\w+)$/)) || (m = t.match(/^#ifndef\s+(\w+)$/))) {
      const neg = t.startsWith('#ifndef');
      const yes = (m[1] in d) !== neg;
      stack.push({ parent: stack.length ? stack[stack.length - 1].active : true, taken: yes, active: yes });
      continue;
    }
    if (t.startsWith('#if ')) {
      const yes = evalExpr(t.slice(4));
      stack.push({ parent: stack.length ? stack[stack.length - 1].active : true, taken: yes, active: yes });
      continue;
    }
    if (t.startsWith('#elif ')) {
      const s = stack[stack.length - 1];
      const yes = !s.taken && evalExpr(t.slice(6));
      s.taken = s.taken || yes; s.active = s.parent && yes;
      continue;
    }
    if (t === '#else') {
      const s = stack[stack.length - 1];
      s.active = s.parent && !s.taken; s.taken = true;
      continue;
    }
    if (t === '#endif') { stack.pop(); continue; }
    if (t.startsWith('#')) continue; // precision / version / extension / pragma
    if (stack.every((s) => s.active)) out.push(line);
  }
  const expand = (line) => {
    if (/^\s*attribute\b/.test(line)) return line;
    let cur = line;
    for (let pass = 0; pass < 3; pass++) {
      const next = cur.replace(/\b([A-Za-z_]\w*)\b/g, (name) =>
        name in d && typeof d[name] === 'string' && d[name] !== '' ? `(${d[name]})` : name);
      if (next === cur) break;
      cur = next;
    }
    return cur;
  };
  return out.map(expand).map(expandExps).flatMap((line) => {
    const m = line.match(/^(\s*)(float|int|bool|vec[234]|mat[234]|Shore|SeaState\w*)(\s+)(\w+(?:\s*,\s*\w+)+)(\s*;.*)$/);
    if (!m) return [line];
    return m[4].split(',').map((n) => `${m[1]}${m[2]}${m[3]}${n.trim()}${m[5]}`);
  }).join('\n');
}
/** Drop void main() and everything past it; the transpiler gets declarations only. */
export function stripMain(src) {
  const i = src.search(/\bvoid\s+main\s*\(/);
  if (i < 0) return src;
  const open = src.indexOf('{', i);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(0, i) + src.slice(j + 1);
  }
  throw new Error('stripMain: unbalanced main()');
}
/** GLSL built-ins the decoder leaves as-is; TSL supplies these names itself. */
/** Rewrite early returns in a GLSL function body into a single exit.
 * `if (C) return V; REST` -> `if (C) { __r = V; } else { REST }`, recursively.
 * Only this shape is handled; anything else is reported and left unchanged. */
/** Generate a TSL JS module IN MEMORY from a .glsl function body and its defines.
 * The Vite plugin calls this for `*.glsl?tsl&variant=x`; nothing generated is committed.
 * Defines come from the material's ONE JSON file, read by both WebGL and TSL. */
/** Transpile GLSL declarations with the struct-aware encoder. Exported for the unit test. */
/** struct PARAMETER name -> its member set. Only parameters: a local vec4 named
 * `r` in another function must keep its .x swizzle, not become .get('x'). */
export function structParamMembers(src) {
  const defs = new Map();
  for (const m of src.matchAll(/\bstruct\s+(\w+)\s*\{([^}]*)\}/g)) {
    const set = new Set();
    for (const f of m[2].matchAll(/\b(?:float|int|bool|vec[234]|mat[234])\s+(\w+)\s*;/g)) set.add(f[1]);
    defs.set(m[1], set); 
  }
  const out = new Map();
  for (const [t, set] of defs)
    for (const m of src.matchAll(new RegExp(`[(,]\\s*(?:inout\\s+)?${t}\\s+(\\w+)\\s*[,)]`, 'g')))
      out.set(m[1], set);
  return out;
}
/** The Linker records plain `p = ..` assignments, but NOT swizzle targets
 * (`p.x = ..`), compounds (`p += ..`) or ++/--. TSLEncoder only makes a parameter
 * mutable when `linker.assignments.length > 0`, so mark those params explicitly. */
const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '++', '--']);
function mentions(node, name, depth = 0) {
  if (!node || depth > 12) return false;
  if (node.isAccessor && typeof node.property === 'string' && node.property.split('.')[0] === name) return true;
  if (node.name === name) return true;
  for (const k of Object.keys(node)) {
    if (k === 'parent' || k === 'linker') continue;
    const v = node[k];
    if (Array.isArray(v)) { for (const x of v) if (mentions(x, name, depth + 1)) return true; }
    else if (v && typeof v === 'object' && mentions(v, name, depth + 1)) return true;
  }
  return false;
}
/** True if `name` is an assignment target (member / swizzle / compound too). */
function isAssignedTo(root, name) {
  const seen = new Set(), walk = (n, d = 0) => {
    if (!n || d > 14 || seen.has(n)) return false;
    seen.add(n);
    if (n.isOperator && ASSIGN_OPS.has(n.type) && mentions(n.left, name)) return true;
    for (const k of Object.keys(n)) {
      if (k === 'parent' || k === 'linker') continue;
      const v = n[k];
      if (Array.isArray(v)) { for (const x of v) if (walk(x, d + 1)) return true; }
      else if (v && typeof v === 'object' && walk(v, d + 1)) return true;
    }
    return false;
  };
  return walk(root);
}
function markMutableParams(ast) {
  for (const fn of ast.body) {
    if (!fn.isFunctionDeclaration || !fn.params) continue;
    for (const param of fn.params) {
      // inout/out: the caller's variable IS the parameter. TSLEncoder copies every assigned param into a
      // local `<name>_immutable.toVar()`, which for an inout param throws every write away.
      if (param.qualifier === 'inout' || param.qualifier === 'out') { if (param.linker?.assignments) param.linker.assignments.length = 0; continue; }
      if (param.linker?.assignments?.length) continue;
      if (isAssignedTo(fn, param.name)) param.linker.assignments.push(fn); // encoder tests .length
    }
  }
}
/** A layout Fn becomes its own WGSL function: attributes only exist as vertex
 * entry-point inputs and uniforms are only collected from the main graph, so any
 * function reading a global (directly or through a callee) must be INLINED
 * (layout:false). Pure maths keeps its layout. */
export function markInlined(ast, globals, structs = new Set()) {
  const fns = new Map(ast.body.filter((n) => n.isFunctionDeclaration).map((n) => [n.name, n]));
  const direct = new Map(), calls = new Map();
  const texType = (t) => /^(sampler|texture|u?samplerShadow|highp sampler)/.test(String(t));
  for (const [name, fn] of fns)
    if (structs.has(String(fn.type)) || texType(fn.type) ||
        fn.params?.some((p) => structs.has(String(p.type)) || texType(p.type))) direct.set(name, true);
  for (const [name] of fns) if (!direct.has(name)) direct.set(name, false);
  for (const [name, fn] of fns) {
    const deps = new Set(), seen = new Set();
    let reads = false; const walk = (n, d = 0) => {
      if (!n || d > 14 || seen.has(n)) return;
      seen.add(n);
      if (n.isAccessor && (globals.has(String(n.property).split('.')[0]) || globals.has(String(n.object?.name ?? '')))) reads = true;
      if (n.isFunctionCall && n.name !== name) deps.add(n.name);
      for (const k of Object.keys(n)) {
        if (k === 'parent' || k === 'linker') continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach((x) => walk(x, d + 1)); 
        else if (v && typeof v === 'object') walk(v, d + 1);
      }
    };
    walk(fn);
    direct.set(name, Boolean(direct.get(name)) || reads); calls.set(name, deps);
  }
  const dirty = new Set([...direct].filter(([, v]) => v).map(([k]) => k));
  for (let pass = 0; pass < fns.size; pass++) { let changed = false;
    for (const [name, deps] of calls)
      if (!dirty.has(name) && [...deps].some((d) => dirty.has(d))) { dirty.add(name); changed = true; }
    if (!changed) break;
  }
  for (const [name, fn] of fns) if (dirty.has(name)) fn.layout = false;
  return { inlined: dirty.size, kept: fns.size - dirty.size };
}
/** Written LOCALS need .toVar() too: the Linker only records plain `x = ..`,
 * not member (.get) writes, swizzle writes or compounds (same blind spot as params). */
function markWrittenLocals(ast) {
  for (const fn of ast.body) {
    if (!fn.isFunctionDeclaration) continue;
    const decls = [];
    const collect = (n, d = 0) => {
      if (!n || d > 14) return;
      if (n.isVariableDeclaration && n.name) decls.push(n);
      for (const k of Object.keys(n)) {
        if (k === 'parent' || k === 'linker') continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach((x) => collect(x, d + 1));
        else if (v && typeof v === 'object') collect(v, d + 1);
      }
    };
    collect(fn);
    for (const decl of decls) {
      if (isAssignedTo(fn, decl.name)) decl.needsToVar = true;
    }
  }
}
export function transpileSource(src, members = new Map(), globals = new Set(), stats = null) {
  const ast = new GLSLDecoder().parse(src);
  new Linker().process(ast);
  markMutableParams(ast);
  markWrittenLocals(ast);
  if (globals.size) {
    const structs = new Set([...src.matchAll(/\bstruct\s+(\w+)\s*\{/g)].map((m) => m[1]));
    const s = markInlined(ast, globals, structs);
    if (stats) Object.assign(stats, s);
  }
  return new StructAwareEncoder(members).emit(ast);
}
/** Collect global names from the GLSLDecoder AST, not a regex: real shaders use
 * precision qualifiers, several names per declaration and array declarations. */
export function astGlobals(src) {
  const ast = new GLSLDecoder().parse(src), out = new Set(), seen = new Set();
  const walk = (n, d = 0) => {
    if (!n || d > 14 || seen.has(n)) return;
    seen.add(n);
    if (n.isUniform || n.isAttribute || n.isVarying || n.isIn || n.isOut) {
      let x = n;
      while (x) { if (x.name) out.add(x.name); x = x.next; }
    }
    for (const k of Object.keys(n)) {
      if (k === 'parent' || k === 'linker') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach((y) => walk(y, d + 1));
      else if (v && typeof v === 'object') walk(v, d + 1);
    }
  };
  walk(ast);
  // three's GLSLDecoder has no `attribute` qualifier (GLSL1 vertex inputs), so those
  // declarations never carry isAttribute; collect them from the source instead.
  for (const m of src.matchAll(/^\s*attribute\s+(?:(?:highp|mediump|lowp)\s+)?\w+\s+(\w+)\s*;/gm)) out.add(m[1]);
  return out;
}
/** Scalar GLSL uniforms are emitted as `uniform( 'float' )` - a TYPE STRING as the
 *  node's value, so three infers the type per builder and can disagree between the
 *  two pipelines the same material is compiled for (observed: f32 in one sea module,
 *  vec2<f32> in the other, which naga rejects and which drops the whole frame).
 *  Emit the numeric default AND pin the type as the second argument so every builder
 *  agrees; vectors keep their type string (they need it for the swizzle type). */
export function numericUniformDefaults(code) {
  return code
    .replace(/\buniform\(\s*'float'\s*\)/g, "uniform( 0.0, 'float' )")
    .replace(/\buniform\(\s*'int'\s*\)/g, "uniform( 0, 'int' )")
    .replace(/\buniform\(\s*'bool'\s*\)/g, "uniform( false, 'bool' )");
}

export function postProcess(outSrc, flat, funcs) {
  const structFields = new Map();
  for (const m of flat.matchAll(/\bstruct\s+(\w+)\s*\{([^}]*)\}/g)) {
    const fields = [...m[2].matchAll(/\b(vec[234]|float|int|bool|mat[234])\s+(\w+)\s*;/g)].map((f) => f[1]);
    structFields.set(m[1], fields); 
  }
  // three emits a leading negative GLSL literal as `- 2.0.mul(x)`, which JS
  // parses as a number with a .mul method (TypeError). Wrap it in a float node;
  // the arithmetic is unchanged (rain.glsl's `(-2.0 * dr * ...)` surfaced it).
  outSrc = outSrc.replace(/= (\w+)\(\);/g, (_m, t) => {
    const f = structFields.get(t);
    return f ? `= ${t}(${f.map((k) => `${k}( 0 )`).join(', ')});` : _m;
  });
  const samplerTypes = new Map();
  for (const m of funcs.matchAll(/\buniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(sampler\w+)\s+(\w+)/g)) samplerTypes.set(m[2], m[1]);
  let usedTex = false;
  outSrc = outSrc.replace(/^const ((?:u|v)\w+) = texture\( \/\* <THREE\.Texture> \*\/ \);$/gm, (_m, n) => {
    const t = samplerTypes.get(n) || 'sampler2D';
    usedTex = true;
    if (t === 'sampler2DArray') return `const ${n} = texture( linearPh( new DataArrayTexture( new Uint8Array( [ 255, 255, 255, 255 ] ), 1, 1, 1 ) ) );`;
    if (t === 'sampler2DShadow') return `const ${n} = texture( new DepthTexture( 1, 1 ) );`;
    if (t === 'samplerCube') return `const ${n} = texture( new CubeTexture() );`;
    return `const ${n} = texture( linearPh( new DataTexture( new Uint8Array( [ 255, 255, 255, 255 ] ), 1, 1 ) ) );`;
  });
  if (usedTex) outSrc = `import { DataTexture, DataArrayTexture, DepthTexture, CubeTexture, LinearFilter } from 'three';\n` +
    `const linearPh = ( t ) => { t.minFilter = LinearFilter; t.magFilter = LinearFilter; t.needsUpdate = true; return t; };\n` + outSrc;
  // three lowers GLSL `%` to `.remainder()`, which TSL lacks; both are integer modulo.
  outSrc = outSrc.replace(/\.remainder\(/g, '.mod(').replace(/- (\d+\.\d+)\.mul\(/g, (_m, n) => `float( -${n} ).mul(`);
  outSrc = outSrc.replace(/\b(false|true)\.toVar\(\)/g, 'bool( $1 ).toVar()').replace(/\b(\d+\.\d+)\.toVar\(\)/g, 'float( $1 ).toVar()');
  // An INLINED (no layout) void function must be declared `Fn( fn, 'void' )`: three's FnNode.call()
  // auto-stacks only calls whose nodeType is 'void' (TSLCore.js:1091). Without it the call comes back
  // wrapped in toVarIntent(), a var emitted only if read, so the void stages vanish from the WGSL.
  const voidFns = new Set([...funcs.matchAll(/^void\s+(\w+)\s*\(/gm)].map((m) => m[1]));
  const L = outSrc.split('\n');
  let open = null;
  for (let i = 0; i < L.length; i++) { const m = L[i].match(/^(?:export )?const (\w+) = \/\*@__PURE__\*\/ Fn\(/);
    if (m) { open = voidFns.has(m[1]) ? m[1] : null; continue; }
    if (open && L[i] === '} );') { L[i] = "}, 'void' );"; open = null; }
    else if (open && L[i].startsWith('} )')) open = null; }
  outSrc = L.join('\n');
  outSrc = outSrc.replace(/^const ((?:u|v)\w+) = (uniform|texture|varying)\(/gm, 'export const $1 = $2(');
  outSrc = outSrc.replace(/^const (\w+) = struct\(/gm, 'export const $1 = struct(');
  return outSrc;
}
export function generateTsl(entry, defines, variant = '') {
  if (/^water\.(vert|frag)\.glsl$/.test(entry))
    return generatePair('water.vert.glsl', 'water.frag.glsl', defines, variant).code;
  // The five near-head materials import their VERTEX path with variant=pair;
  // both stages land in one module so their varyings are the same nodes. The
  // Vite plugin stays untouched (a protected file).
  if (variant === 'pair') return generatePairMain(entry, headPairFor(entry), defines, variant);
  if (/^rock\d/.test(variant)) return generatePairMain('scatter.vert.glsl', 'scatter.frag.glsl', defines, variant);
  if (/^tree\d/.test(variant)) return generatePairMain('tree.vert.glsl', 'tree.frag.glsl', defines, variant); // FW2 oak pair
  const raw = readFileSync(path.join(SHADERS, entry), 'utf8');
  const flat = preprocess(resolveGlsl(raw), defines);
  const noProtos = flat.replace(/^\s*(?:void|float|int|bool|vec[234]|mat[234]|Blade\w*)\s+\w+\s*\([^;{}]*\)\s*;[ \t]*$/gm, '');
  const single = singleExitAll(stripMain(noProtos));
  if (single.complex.length) console.error('glsl2tsl: complex return in', single.complex.join(', '));
  const funcs = stripShadowChain(single.src);
  const globals = astGlobals(funcs), stats = { inlined: 0, kept: 0 };
  const out = transpileSource(funcs, structParamMembers(funcs), globals, stats);
  const header = `/* GENERATED IN MEMORY by tools/glsl2tsl.mjs from ${entry}${variant ? ` (variant ${variant})` : ''} + its #include tree. Do not commit. */\n`;
  const attrs = [...flat.matchAll(/\battribute\s+(vec[234]|float|int|mat[234])\s+(\w+)\s*;/g)].map((m) => `const ${m[2]} = attribute( '${m[2]}', '${m[1]}' );`);
  const preamble = `\n${attrs.join('\n')}\n`;
  const RESERVED = { macro: 'bladeMacro' };
  let outSrc = out.replace(/^\/\/ Three\.js Transpiler r\d+\s*\n/, '\n');
  for (const [from, to] of Object.entries(RESERVED))
    outSrc = outSrc.replace(new RegExp(`\\b${from}: '`, 'g'), `${to}: '`)
      .replace(new RegExp(`\\.get\\( '${from}' \\)`, 'g'), `.get( '${to}' )`);
  outSrc = numericUniformDefaults(postProcess(outSrc, flat, funcs));
  /* TSLEncoder maps `textureLod(arrayTex, vec3(uv, layer), lod)` to
   * `arrayTex.sample( vec3( uv, layer ) ).level( lod )`, but three's TextureNode
   * generateUV() forces a vec2 coord and silently drops .z, so WGSL gets a vec2 on a
   * texture_2d_array and the pipeline is rejected. TextureNode's own `.depth(node)`
   * path emits the array layer as a separate int operand; rewrite only that one
   * generated call, and only for the SHORE_ARRAY variant (WebGL's GLSL is untouched). */
  if (variant === 'array') {
    outSrc = outSrc.replace(
      /uShoreAll\.sample\( vec3\( (\w+), float\( (\w+) \) \) \)/g,
      'uShoreAll.depth( $2 ).sample( $1 )'
    );
  }
  const impEnd = outSrc.indexOf("';") + 2;
  const imports = outSrc.slice(0, impEnd), rest = outSrc.slice(impEnd);
  let js = header + imports + preamble + rest;
  const builtins = ['cameraPosition', 'cameraViewMatrix', 'modelViewMatrix', 'cameraProjectionMatrix', 'uv', 'bool', 'vec2', 'vec3', 'vec4', 'float'];
  const imp = js.match(/^import \{([^}]*)\} from 'three\/tsl';/m);
  if (imp) {
    const have = new Set(imp[1].split(',').map((s) => s.trim()).filter(Boolean));
    const add = builtins.filter((n) => !have.has(n));
    if (add.length) js = js.replace(imp[0], `import { ${[...imp[1].split(',').map((s) => s.trim()).filter(Boolean), ...add].join(', ')} } from 'three/tsl';`);
  }
  const imp2 = js.match(/^import \{([^}]*)\} from 'three\/tsl';/m);
  for (const [glsl, tsl] of Object.entries({ position: 'positionGeometry', normal: 'normalGeometry' })) {
    if (!imp2 || new RegExp(`^(?:export )?const ${glsl} = `, 'm').test(js)) continue;
    if (!new RegExp(`(?<![\\w.'"])${glsl}\\.`).test(js)) continue;
    js = js.replace(imp2[0], `${imp2[0]}\nconst ${glsl} = ${tsl};`).replace(/^import \{([^}]*)\} from 'three\/tsl';/m,
      (_m0, names) => `import { ${names.trim()}, ${tsl} } from 'three/tsl';`);
  }
  // GLSL globals (attributes and module-level `property` scratch) must be visible
  // to the hand-written main() glue: forb.vert's headUv is written by headPart
  // and read by vUv, and forb's aSeed is packed species + seed. Exporting them
  // adds names only - the generated functions themselves are unchanged.
  js = js.replace(/^const (\w+ = (?:attribute|property)\()/gm, 'export const $1');
  if (entry === 'forb.vert.glsl') js = applyForbFix(js);
  js = applyVegShadowTsl(js, defines);
  return js;
}
/** CLI health check only: parse every grass variant, print sizes. No files are written. */
if (import.meta.url === `file://${process.argv[1]}`) {
  const defs = JSON.parse(readFileSync(path.join(ROOT, 'src/render/grass/grassDefines.json'), 'utf8'));
  for (const [variant, d] of Object.entries(defs)) {
    const js = generateTsl('grass.vert.glsl', d, variant);
    console.log(`grass.vert.glsl?tsl&variant=${variant}  ${js.split('\n').length} lines  ${(js.match(/export const /g) || []).length} fns`);
  }
}