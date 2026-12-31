/* glsl2tsl.test.mjs - the struct-member fix must survive generator edits.
 * A TSL struct exposes members with .get('name'); plain JS properties are undefined
 * at build time (that was the W0b bladeColour: bl.linT failure). Swizzles are not
 * struct members and must stay as .x / .rgb. */
import { describe, it, expect } from 'vitest';
import { transpileSource, structParamMembers, singleExitAll, singleExitBody } from './glsl2tsl.mjs';
import { lowerGlslBuiltins, numericUniformDefaults } from './glsl2tslPair.mjs';
import { generateTsl } from './glsl2tsl.mjs';
import { readFileSync } from 'node:fs';

describe('single-exit rewrite', () => {
  it('handles a condition that contains parentheses', () => {
    const r = singleExitBody('float', 'if (inside(uv) <= 0.0) return 5.0;\nx = 1.0;\nreturn x;');
    expect(r.changed).toBe(true);
    expect(r.body).not.toMatch(/return\s+5\.0/);
    expect(r.body).toContain('ggR_float');
  });

  it('rewrites a struct-returning function with an early exit', () => {
    const src = 'struct Shore { vec3 disp; float foam; };\n' +
      'Shore shorePair(vec2 uv) { if (shoreInside(uv) <= 0.0) return Shore(vec3(0.0), 0.0);\n' +
      '  Shore s; s.foam = uv.x; return s; }';
    const r = singleExitAll(src);
    expect(r.src).toContain('ggR_Shore = Shore()');
    expect(r.src).toMatch(/return ggR_Shore;/);
    expect(r.src).not.toMatch(/return Shore\(/);
  });
});

describe('numericUniformDefaults (S2)', () => {
  it('turns scalar uniform type strings into numeric defaults', () => {
    const code = [
      "export const a = uniform( 'float' );",
      "export const b = uniform( 'int' );",
      "export const c = uniform( 'bool' );",
      "export const d = uniform( 'vec3' );"
    ].join('\n');
    const out = numericUniformDefaults(code);
    expect(out).toContain("export const a = uniform( 0.0, 'float' );");
    expect(out).toContain("export const b = uniform( 0, 'int' );");
    expect(out).toContain("export const c = uniform( false, 'bool' );");
    expect(out).toContain("export const d = uniform( 'vec3' );"); // vectors keep the type-string form
  });
});

describe('generated sea module', () => {
  it('lowers GLSL isnan/isinf to node predicates', () => {
    const code = `export const q = Fn( () => { isnan( v ); isinf( v ); }, { v: 'float', return: 'bool' } );`;
    const out = lowerGlslBuiltins(code);
    expect(out).toContain('floatBitsToUint( v ).and( uint( 2139095040 ) )');
    expect(out).toContain('floatBitsToUint( v ).and( uint( 8388607 ) )');
    expect(out).toContain('abs( v ).greaterThan( 3.4028234663852886e38 )');
    expect(out).not.toContain('3.4028235e38');
    expect(out).not.toMatch(/\bisnan\(/);
    expect(out).not.toMatch(/\bisinf\(/);
  });

  it('binds the four slope cascades as one 2D-array texture on WebGPU', () => {
    const defs = JSON.parse(readFileSync(new URL('./../src/render/water/waterDefines.json', import.meta.url), 'utf8'));
    for (const [variant, def] of Object.entries(defs)) {
      const out = generateTsl('water.frag.glsl', def, variant);
      expect(out).toContain('uSlopeArray = texture(');
      expect((out.match(/uSlopeArray\.depth\( [0-3] \)/g) || []).length).toBe(4);
      // 15 water/builtin samples plus the Cloud Lab equirect layer sample in lib/clouds.glsl.
      expect((out.match(/\btexture\(/g) || []).length).toBe(16);
      expect(out).not.toMatch(/export const uSlope[0-3] = texture\(/);
    }
  });

  it('emits no overloadingFn for any water variant', () => {
    const defs = JSON.parse(readFileSync(new URL('./../src/render/water/waterDefines.json', import.meta.url), 'utf8'));
    for (const [variant, def] of Object.entries(defs))
      expect(generateTsl('water.frag.glsl', def, variant)).not.toMatch(/\boverloadingFn\b/);
  });
});

describe('glsl2tsl struct-aware encoder', () => {
  it('emits .get(name) for struct members and keeps swizzles', () => {
    const src = `
      struct S { float a; vec2 b; };
      float f(S s) { return s.a + s.b.x; }
    `;
    const code = transpileSource(src, structParamMembers(src));
    expect(code).toMatch(/\.get\( 'a' \)/);
    expect(code).toMatch(/\.get\( 'b' \)\.x/);
    expect(code).not.toMatch(/\.a\b/);
  });

  it('inlines global readers and their callers, keeps pure functions', () => {
    const src = `
      uniform float uK;
      float f() { return uK; }
      float g() { return f(); }
      float h(float x) { return x * x; }
    `;
    const code = transpileSource(src, new Map(), new Set(['uK']));
    const f = code.match(/const f =[\s\S]*?\n\} \)?;?/)?.[0] ?? '';
    const g = code.match(/const g =[\s\S]*?\n\} \)?;?/)?.[0] ?? '';
    const h = code.match(/const h =[\s\S]*?\n\}, \{[\s\S]*?\);/)?.[0] ?? '';
    expect(f).not.toMatch(/return: 'float'/); // inlined: no layout object
    expect(g).not.toMatch(/return: 'float'/); // caller of a global reader also inlined
    expect(h).toMatch(/return: 'float'/); // pure maths keeps its layout
  });

  it('inlines functions with texture/sampler params and their callers', () => {
    const src = 'float g(sampler2D m) { return 1.0; } float f(sampler2D m) { return g(m); }';
    const code = transpileSource(src, new Map(), new Set(['m']));
    const g = code.match(/const g =[\s\S]*?\);/)?.[0] ?? '';
    const f = code.match(/const f =[\s\S]*?\);/)?.[0] ?? '';
    expect(g).not.toMatch(/return: 'float'/);
    expect(f).not.toMatch(/return: 'float'/);
  });

  it('rewrites early returns to a single exit', () => {
    const out = singleExitAll('bool f(float a) { if (a > 1.0) return false; a += 1.0; return a > 0.5; }');
    expect(out.changed).toBe(1);
    expect(out.src).toMatch(/ggR_bool = false/);
    expect(out.src).toMatch(/return ggR_bool/);
    expect(out.complex).toEqual([]);
  });

  it('marks written locals with .toVar()', () => {
    const code = transpileSource('vec3 f() { vec3 p = vec3(1.0); p.x = 2.0; return p; }');
    expect(code).toMatch(/vec3\( 1.0 \)\.toVar\(\)/);
  });

  it('marks params assigned via swizzle or compound as mutable', () => {
    const code = transpileSource('vec2 f(vec2 a) { a.x = 1.0; a += vec2( 2.0 ); return a; }');
    expect(code).toMatch(/a_immutable/);
    expect(code).toMatch(/\.toVar\(/);
  });
});

describe('dissolve (signed LOD keep)', () => {
  it('the generated WebGPU dissolve keeps the outgoing (negative) half', async () => {
    const { generateTsl } = await import('./glsl2tsl.mjs');
    const fs = await import('node:fs');
    const defs = JSON.parse(fs.readFileSync(new URL('./treeDefines.json', import.meta.url), 'utf8'));
    const js = generateTsl('tree.vert.glsl', defs.tree0_stand_dissolve, 'tree0_stand_dissolve');
    const body = js.slice(js.indexOf('export const dissolve'), js.indexOf("}, 'void' );", js.indexOf('export const dissolve')));
    expect(body).toMatch(/keep\.lessThan\( 0\.0 \)\.and\( h\.lessThanEqual\( k \) \)/);
    expect(body).toMatch(/keep\.greaterThanEqual\( 0\.0 \)\.and\( h\.greaterThan\( k \) \)/);
  });
});
