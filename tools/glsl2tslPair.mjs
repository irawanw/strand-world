/* glsl2tslPair.mjs - build-time TSL for a two-stage shader pair. The two
 * stages share one node graph so their varyings/uniforms are the same nodes.
 * `generatePair` strips both mains (water); `generatePairMain` keeps them as
 * `mainVert`/`mainFrag` (near heads), so a material's glue calls the generated
 * stages instead of re-typing the maths. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  resolveGlsl, preprocess, stripMain, singleExitAll, astGlobals,
  structParamMembers, transpileSource, postProcess, numericUniformDefaults
} from './glsl2tsl.mjs';
export { numericUniformDefaults };
import { stripShadowChain, applyVegShadowTsl } from './vegShadowGen.mjs';
const ROOT = path.join(import.meta.dirname, '..');
const SHADERS = path.join(ROOT, 'src/shaders');

/** The two stages declare the same U bundle; drop repeated declarations. */
function dedupeDecls(src) {
  const seen = new Set();
  return src.split('\n').filter((l) => {
    const k = l.trim();
    if (!/^(uniform|varying|attribute|const)\b/.test(k)) return true;
    if (seen.has(k)) return false;
    seen.add(k); return true;
  }).join('\n');
}
/** The vertex path of a near-head pair names its fragment stage here. */
const HEAD_PAIRS = {
  'forbHead.vert.glsl': 'forbHead.frag.glsl',
  'forbCaps.vert.glsl': 'forbCaps.frag.glsl',
  'forbHeadDandelion.vert.glsl': 'forbHeadDandelion.frag.glsl',
  'forbHeadYarrow.vert.glsl': 'forbHeadYarrow.frag.glsl',
  'forbHeadPoppy.vert.glsl': 'forbHeadPoppy.frag.glsl'
};
export function headPairFor(entry) {
  if (!HEAD_PAIRS[entry]) throw new Error(`glsl2tsl: no pair variant for ${entry}`);
  return HEAD_PAIRS[entry];
}
/** Build one module holding BOTH stages with their main() transpiled. The
 * GLSL stays the single source of truth; only the clip/colour outputs are
 * exported as properties for the hand-written material glue. */
export function generatePairMain(entryA, entryB, defines, variant = '') {
  const seen = new Set();
  // Each stage is preprocessed on its own: a shared #include is resolved once
  // per stage, then duplicate declarations are dropped after the join.
  const stages = [entryA, entryB].map((e, k) => {
    const raw = resolveGlsl(readFileSync(path.join(SHADERS, e), 'utf8'), seen);
    return preprocess(raw, defines).replace(/\bvoid\s+main\s*\(/,
      k === 0 ? 'void mainVert(' : 'void mainFrag(');
  });
  const flat = dedupeDecls(stages.join('\n'));
  const noProtos = flat.replace(/^\s*(?:void|float|int|bool|vec[234]|mat[234]|Blade\w*|SeaState\w*)\s+\w+\s*\([^;{}]*\)\s*;[ \t]*$/gm, '');
  const funcs = stripShadowChain(singleExitAll(noProtos).src);
  const transpiled = postProcess(
    transpileSource(funcs, structParamMembers(funcs), astGlobals(flat), { inlined: 0, kept: 0 }),
    funcs, funcs
  );
  // Both stages declare the shared U bundle; the transpiler emits one node per
  // declaration, so drop the second copy (same uniform name -> same node).
  const seenOut = new Set();
  const out = transpiled.split('\n').filter((l) => {
    const m = l.match(/^(?:export )?const (\w+) = /);
    if (!m) return true;
    if (seenOut.has(m[1])) return false;
    seenOut.add(m[1]); return true;
  }).join('\n');
  const attrs = [...funcs.matchAll(/\battribute\s+(vec[234]|float|int|mat[234])\s+(\w+)\s*;/g)]
    .map((m) => `export const ${m[2]} = attribute( '${m[2]}', '${m[1]}' );`);
  /* mainVert assigns gl_Position, mainFrag assigns gl_FragColor. Both are GLSL
   * built-ins the transpiler leaves undeclared; TSL properties hold them for the
   * glue to read after calling the generated stage. */
  const poly = [`// ${entryA} + ${entryB} (variant ${variant}) - generated, do not edit.`];
  if (/\bgl_Position\b/.test(funcs)) poly.push("export const gl_Position = property( 'vec4' );");
  if (/\bgl_FragColor\b/.test(funcs) && !/const gl_FragColor\s*=/.test(out))
    poly.push("export const gl_FragColor = property( 'vec4' );");
  const firstImport = out.indexOf("';") + 2;
  let js = out.slice(0, firstImport) + '\n' + poly.join('\n') + '\n' + attrs.join('\n') + '\n' + out.slice(firstImport);
  // property/attribute/screenCoordinate are used by the polyfills and the
  // transpiler's own gl_FragCoord shim; make sure they are all imported.
  // Legacy GLSL built-ins the transpiler does not declare on its own.
  const geom = [['position', 'positionGeometry'], ['normal', 'normalGeometry']]
    .filter(([glsl]) => new RegExp(`(?<![\\w.'"])${glsl}\\b`).test(js) && !new RegExp(`^const ${glsl} = `, 'm').test(js))
    .map(([glsl, tsl]) => `const ${glsl} = ${tsl};`);
  if (geom.length) {
    const at = js.indexOf('\n', js.indexOf("from 'three/tsl';")) + 1;
    js = js.slice(0, at) + geom.join('\n') + '\n' + js.slice(at);
  }
  const imp = js.match(/^import \{([^}]*)\} from 'three\/tsl';/m);
  if (imp) {
    const have = new Set(imp[1].split(',').map((s) => s.trim()).filter(Boolean));
    const add = ['property', 'attribute', 'screenCoordinate', 'cameraPosition',
      'cameraViewMatrix', 'cameraProjectionMatrix', 'modelViewMatrix',
      'positionGeometry', 'normalGeometry', 'bool', 'frontFacing']
      .filter((n) => !have.has(n));
    if (add.length) js = js.replace(imp[0], `import { ${[...imp[1].split(',').map((s) => s.trim()).filter(Boolean), ...add].join(', ')} } from 'three/tsl';`);
  }
  /* three's legacy GLSL names (viewMatrix/projectionMatrix) have no TSL export;
   * alias them to the camera nodes the WebGL stages actually mean. */
  /* A laid-out Fn becomes a separate WGSL function, where vertex attributes
   * and the fragment's screen coordinate are out of scope. These two helpers
   * are layout-free so they inline into mainVert/mainFrag instead. */
  const replaceFn = (name, body) => {
    const start = js.indexOf(`export const ${name} = `);
    if (start < 0) return;
    const next = js.indexOf('\nexport const ', start + 1);
    js = js.slice(0, start) + body + '\n' + js.slice(next < 0 ? js.length : next + 1);
  };
  // GLSL `vUv = uv` means the VERTEX ATTRIBUTE; TSL imports `uv` as a function.
  // Without the call the varying holds a function object and every texture read
  // samples garbage (the W3a rocks came out solid black).
  js = js.replace(/\bvUv\.assign\(\s*uv\s*\)/g, 'vUv.assign( uv() )');
  js = js.replace(/\buv\.([xy])\.mul\( r \)/g, 'uv().$1.mul( r )'); // FW2 tree ground mark
  js = js.replace(/\bgl_FrontFacing\b/g, 'frontFacing'); // FW2: TSL's double-sided flag
  // FW2: preprocess treats `#elif defined(X)` numeric literals as 0, so the
  // LEAF_INSTANCED branch of tree.vert falls through to aDepth (not declared
  // on leaf instances). The volume-leaf variant carries depth in iData.y.
  if ('LEAF_INSTANCED' in defines) js = js.replace(/\bvDepth\.assign\(\s*aDepth\s*\)/, 'vDepth.assign( iData.y )');
  // GLSL file-scope `const float` becomes a bare JS identifier in generated WGSL;
  // emit the one the cutout chunk uses, with its value read from the GLSL.
  replaceFn('plantKey', 'export const plantKey = () => fract( aSeed ).mul( 4096.0 );');
  js = applyVegShadowTsl(js, defines);
  // HQ2: the generator hand-writes dissolve because a laid-out Fn cannot read
  // screenCoordinate. For OPAQUE_LEAF the GLSL body is already empty (no discard)
  // and emitting the hand-written version would put a Discard() back into the WGSL,
  // defeating early-Z. Emit a no-op twin in that case only.
  if ('OPAQUE_LEAF' in defines) {
    replaceFn('dissolve', `export const dissolve = /*@__PURE__*/ Fn( ( [ keep ] ) => {}, 'void' );`);
  } else {
    replaceFn('dissolve', `export const dissolve = /*@__PURE__*/ Fn( ( [ keep ] ) => {
    const px = vec2( screenCoordinate.x, screenCoordinate.y.oneMinus() );
    const h = bayer4( px ), k = abs( keep );
    // dither.glsl: a NEGATIVE keep is the outgoing half (drawn where h > |keep|), a positive
    // keep the incoming half (drawn where h <= keep), so the two levels of a fade are exact
    // complements. The old body ignored the sign: the outgoing level vanished at fade start.
    const hidden = keep.lessThan( 0.0 ).and( h.lessThanEqual( k ) ).or( keep.greaterThanEqual( 0.0 ).and( h.greaterThan( k ) ) );
    If( keep.lessThan( 1.0 ).and( hidden ), () => { Discard(); } );
  }, 'void' );`);
  }
  const alias = (/\bviewMatrix\b/.test(js) && !/^const viewMatrix = /m.test(js)
      ? 'const viewMatrix = cameraViewMatrix;\n' : '') +
    (/\bprojectionMatrix\b/.test(js) && !/^const projectionMatrix = /m.test(js)
      ? 'const projectionMatrix = cameraProjectionMatrix;\n' : '');
  if (alias) {
    const at = js.indexOf('\n', js.indexOf("from 'three/tsl';")) + 1;
    js = js.slice(0, at) + alias + js.slice(at);
  }
  const cut = flat.match(/const\s+float\s+CUTOUT_FLOOR\s*=\s*([\d.]+)/);
  if (cut && /\bCUTOUT_FLOOR\b/.test(js) && !/^const CUTOUT_FLOOR/m.test(js))
    js += `\nconst CUTOUT_FLOOR = ${cut[1]};\n`; // after replaceFn tail rebuilds
  return js;
}
/** GLSL ES 3.00 isnan/isinf have no TSL node. isinf tests the largest finite
 *  float (FLT_MAX exactly: 3.4028235e38 is above it and WGSL rejects the literal).
 *  isnan cannot use x != x: Dawn may fold that to false; test the IEEE-754 bits
 *  instead. The sea GLSL renames its overload groups to unique names, so the
 *  generated module must NEVER contain an overloadingFn. */
export function lowerGlslBuiltins(code) {
  const bits = (a) => `floatBitsToUint( ${a.trim()} )`;
  const exp = 'uint( 2139095040 )'; // 0x7f800000
  const mant = 'uint( 8388607 )';    // 0x007fffff
  return code
    .replace(/\bisnan\(\s*([^()]+?)\s*\)/g, (_m, a) =>
      `${bits(a)}.and( ${exp} ).equal( ${exp} ).and( ${bits(a)}.and( ${mant} ).notEqual( uint( 0 ) ) )`)
    .replace(/\bisinf\(\s*([^()]+?)\s*\)/g, (_m, a) =>
      `abs( ${a.trim()} ).greaterThan( 3.4028234663852886e38 )`);
}

/** WebGPU allows 16 sampled textures per fragment stage but the sea samples
 *  18 distinct GLSL samplers. The four slope cascades have identical format,
 *  size and mips, so bind them as one 2D-array texture (WebGPU-only mapping).
 *  The GLSL source and the WebGL path are untouched: layer c is the very texel
 *  uSlope{c} sampled, with the same filtering, mips and repeat wrap. */
/** P6: the water variant turns TONE_MAPPING on, so `tm()` is the curve the WebGL
 *  material applies itself. Lower that to three's node function with the frame
 *  exposure (the GLSL uniform uSeaExposure), and tone-map the two screen-space sea
 *  buffers at the tap the GLSL assumes is already display-referred. */
export function lowerSeaToneMapping(code) {
  // A real call has an argument; the shader's doc comment spells `toneMapping()`
  // and must not switch the whole pass on when TONE_MAPPING is off.
  if (!/toneMapping\(\s*[^)\s]/.test(code)) return code;
  code = code.replace(/\btoneMapping\(\s*([^();]+?)\s*\)/g,
    'acesFilmicToneMapping( $1, uSeaExposure )');
  if (/uSceneColor\.sample\(/.test(code))
    code = code.replace(/uSceneColor\.sample\(\s*([^();]+?)\s*\)\.rgb/g,
      'tm( uSceneColor.sample( $1 ).rgb )');
  // `tm` must be INLINED, not emitted as its own WGSL function: a uniform read
  // inside a layout function is bound through that function's object struct, and
  // three named the exposure slot by index in one of the two sea pipelines and
  // emitted a `vec2<f32>` member for it (naga: "expected f32, got vec2<f32>" -
  // the invalid pipeline drops the whole frame, which is what "the sea is almost
  // invisible" looked like). Inlining puts the read back in the main graph.
  {
    const at = code.indexOf('export const tm = ');
    if (at >= 0) {
      const end = code.indexOf("}, { c: 'vec3', return: 'vec3' } );", at);
      if (end >= 0) {
        const tail = "}, { c: 'vec3', return: 'vec3' } );";
        code = code.slice(0, end) + '}, false );' + code.slice(end + tail.length);
      }
    }
  }
  if (/uReflection\.sample\(/.test(code)) {
    code = code.replace(/uReflection\.sample\(\s*([^();]+?)\s*\)\.level\(\s*0\.0\s*\)/g,
      'tmTap( uReflection.sample( $1 ).level( 0.0 ) )');
    if (!/^const tmTap = /m.test(code))
      code = code.replace(/^(export const tm = )/m,
        'const tmTap = ( v ) => vec4( tm( v.rgb ), v.a );\n$1');
  }
  return code;
}

export function mapSlopeCascadesToArray(code) {
  const decls = [...code.matchAll(/^export const uSlope[0-3] = texture\( linearPh\( new DataTexture\([^\n]*\);$/gm)];
  if (decls.length !== 4) return code;
  code = code.replace(decls.map((d) => d[0]).join('\n'),
    'export const uSlopeArray = texture( slopeArrayPh( new DataArrayTexture( new Uint16Array( 256 * 256 * 4 * 4 ), 256, 256, 4 ) ) );');
  for (let c = 0; c < 4; c++) {
    code = code.replaceAll(`cascadeSlope( uSlope${c},`, `cascadeSlope( uSlopeArray.depth( ${c} ),`);
    code = code.replaceAll(`uSlope${c}.sample(`, `uSlopeArray.depth( ${c} ).sample(`);
  }
  return code;
}

/** three comments out a value `return` inside an If()/Else() callback of an
 * inline Fn, silently dropping the statement. The single-exit rewrite must
 * remove those first; if one survives, fail the build and name the fn. */
export function assertNoInlineReturns(code, label) {
  for (let at = code.indexOf('If('); at >= 0; at = code.indexOf('If(', at + 1)) {
    let d = 0, end = -1;
    for (let i = at + 2; i < code.length; i++) {
      if (code[i] === '(') d++;
      else if (code[i] === ')' && --d === 0) { end = i; break; }
    }
    if (end < 0) continue;
    if (!/\breturn\b/.test(code.slice(at, end))) continue;
    const name = [...code.slice(0, at).matchAll(/export const (\w+)/g)].pop()?.[1] ?? '?';
    throw new Error(`glsl2tsl: ${label}: inline If() inside ${name} still has a return; the single-exit rewrite missed it`);
  }
  return code;
}

export function generatePair(entryA, entryB, defines, _variant = '') {
  const seen = new Set();
  const raw = [entryA, entryB].map((e) => resolveGlsl(readFileSync(path.join(SHADERS, e), 'utf8'), seen)).join('\n');
  let flat = preprocess(raw, defines);
  flat = dedupeDecls(flat);
  const noProtos = flat.replace(/^\s*(?:void|float|int|bool|vec[234]|mat[234]|Blade\w*|SeaState\w*)\s+\w+\s*\([^;{}]*\)\s*;[ \t]*$/gm, '');
  const stripped = stripMain(stripMain(noProtos));
  const single = singleExitAll(stripped);
  const funcs = single.src;
  const globals = astGlobals(funcs);
  const stats = { inlined: 0, kept: 0 };
  let out0 = transpileSource(funcs, structParamMembers(funcs), globals, stats);
  out0 = postProcess(out0, flat, funcs);
  let out = out0;
  // The pair builder (water.vert+frag) does not run generatePairMain's polyfills.
  // GLSL gl_FrontFacing has no TSL global by that name; import and use the real
  // node, or the water surface material fails to build and draws black.
  out = numericUniformDefaults(out);
  out = lowerGlslBuiltins(out);
  if (entryA.includes('water') || entryB.includes('water')) out = mapSlopeCascadesToArray(out);
  out = lowerSeaToneMapping(out);
  const imp = out.match(/^import \{([^}]*)\} from 'three\/tsl';/m);
  // Detect from the GENERATED code: the transpiler invents `bool( false )` and
  // rewrites gl_FrontFacing, so the GLSL source itself may not contain them.
  const alias = (/\bviewMatrix\b/.test(out) ? 'const viewMatrix = cameraViewMatrix;\n' : '') +
    (/\bprojectionMatrix\b/.test(out) ? 'const projectionMatrix = cameraProjectionMatrix;\n' : '');
  const add = [
    ...(/\bgl_FrontFacing\b|\bfrontFacing\b/.test(out) ? ['frontFacing'] : []),
    ...(/\bbool\s*\(/.test(out) ? ['bool'] : []),
    ...(/\bacesFilmicToneMapping\b/.test(out) ? ['acesFilmicToneMapping'] : []),
    ...(/\bfloatBitsToUint\s*\(/.test(out) ? ['floatBitsToUint', 'uint'] : []),
    ...(alias ? ['cameraViewMatrix', 'cameraProjectionMatrix'] : [])
  ].filter((n) => imp && !new RegExp(`\\b${n}\\b`).test(imp[1]));
  if (add.length) out = out.replace(imp[0], `import { ${imp[1].trim()}, ${add.join(', ')} } from 'three/tsl';`);
  out = out.replace(/\bgl_FrontFacing\b/g, 'frontFacing');
  // A nested struct member reached through .get('shore') must itself use .get():
  // the transpiler emits `.get( 'shore' ).lip`, which is undefined at graph build
  // time. The Shore fields are fixed by lib/shore.glsl's struct declaration.
  out = out.replace(/\.get\(\s*'shore'\s*\)\.(disp|slope|foam|wave0|breaking0|dir|lip|residual)\b/g,
    (_m, f) => `.get( 'shore' ).get( '${f}' )`);
  if (/\buSlopeArray\b/.test(out)) {
    const helper = [
      'const slopeArrayPh = ( t ) => {',
      ' t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter;',
      ' t.wrapS = RepeatWrapping; t.wrapT = RepeatWrapping;',
      ' t.type = HalfFloatType; t.format = RGBAFormat;',
      ' t.generateMipmaps = true; t.needsUpdate = true; return t; };\n'
    ].join('');
    out = out.replace(/^import \{([^}]*)\} from 'three';/m, (_m, names) => {
      const have = new Set(names.split(',').map((n) => n.trim()));
      const add = ['DataArrayTexture', 'LinearMipmapLinearFilter', 'RepeatWrapping', 'HalfFloatType', 'RGBAFormat'].filter((n) => !have.has(n));
      return `import { ${[...have, ...add].join(', ')} } from 'three';`;
    });
    out = out.replace(/(const linearPh = [^\n]*\n)/, `$1${helper}`);
  }
  if (alias) out = alias + out;
  assertNoInlineReturns(out, `${entryA}+${entryB}`);
  if (/\boverloadingFn\b/.test(out))
    throw new Error(`glsl2tsl: ${entryA}+${entryB} generated an overloadingFn; rename the GLSL overloads`);
  return { code: out, names: [...out.matchAll(/export const (\w+)/g)].map((m) => m[1]) };
}
