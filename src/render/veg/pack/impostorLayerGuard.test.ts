/* Regression guards for bugs that came back before (docs/FOREST_BUG_LEDGER.md). Each test names
 * its ledger row. A failure here means a known bug is about to return - fix the code, not the test. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { VARIANTS } from '../../../catalog/props/variants';
import { impostorBlendMaterial, type PackU } from './impostorBlendTsl';

const src = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('forest bug ledger guards', () => {
  it('B1: the atlas layer index is ROUNDED before .depth() (an i32 cast truncates 2.9999 -> 2)', () => {
    const tsl = src('./impostorMaterialTsl.ts');
    const call = tsl.match(/\.depth\(([^;]*)\)/)?.[1] ?? '';
    expect(call).toMatch(/floor\(vLayer\.add\(f\(0\.5\)\)\)/);
  });
  it('B1: every variant has its own pack (two rows on one pack = two sizes drawing one atlas)', () => {
    const packs = VARIANTS.map((v) => `${v.pack.kind}-${v.pack.index}`);
    expect(new Set(packs).size).toBe(packs.length);
    expect(new Set(VARIANTS.map((v) => v.id)).size).toBe(VARIANTS.length);
  });
  it('E1: the field covThr table row is ROUNDED, never .depth(vLayer) truncation', () => {
    const tsl = src('./impostorBlendTsl.ts');
    expect(tsl).toMatch(/Q\.floor\(vLayer\.add\(f\(0\.5\)\)\)/);
    expect(tsl).not.toMatch(/\.depth\(vLayer\)/);
  });
  it('B15: the bake twin never inherits the page light rig from ?t', () => {
    const bake = src('./bakeFromStand.ts');
    expect(bake).toMatch(/const BAKE_LIGHT_KEYS = \['uKeyColor', 'uSunDir', 'uCloudLit'\]/);
    expect(bake).toMatch(/mat\.uniforms\[k\] = \{ value: want\.clone\(\) \}/);
  });
  it('E1: atlas arrays reject a mixed normalEnc set (vec3 read as oct is garbage)', () => {
    const arr = src('./atlasArray.ts');
    expect(arr).toMatch(/normalEnc/);
    expect(arr).toMatch(/throw new Error\(`atlasArray: pack .* normalEnc/);
  });
  it('PT.10f: two blend materials own DISTINCT pack-uniform nodes (shared ones drew ' +
    'ground plants with the oak frame - black squares, vanishing groves)', () => {
    const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const fakeSrc = (radius: number): THREE.ShaderMaterial => new THREE.ShaderMaterial({
      uniforms: {
        uAlbedo: { value: tex }, uNormal: { value: tex }, uAux: { value: tex },
        uGrid: { value: 8 }, uExtent: { value: radius * 1.05 }, uAtlasPx: { value: 2048 },
        uRadius: { value: radius }, uShade: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) },
        uCovThr: { value: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5] }
      }
    });
    const oak = impostorBlendMaterial(fakeSrc(15)) as unknown as THREE.Material;
    const plant = impostorBlendMaterial(fakeSrc(0.6)) as unknown as THREE.Material;
    const a = oak.userData.packU as PackU, b = plant.userData.packU as PackU;
    expect(a).toBeTruthy(); expect(b).toBeTruthy();
    for (const k of ['uRadius', 'uShade', 'uTint', 'uCovA', 'uCovB', 'uGrid', 'uExtent', 'uAtlasPx', 'hole'] as const) {
      expect(a[k], k).not.toBe(b[k]);
    }
    // and each material's nodes carry its OWN pack's values, not the other's
    expect((a.uRadius as never as { value: number }).value).toBe(15);
    expect((b.uRadius as never as { value: number }).value).toBe(0.6);
  });
  it('trees with different leaf looks share ONE shader graph, each with its own values', () => {
    const t = (): THREE.Texture => new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const mk = (ao: number): THREE.Material => impostorBlendMaterial(new THREE.ShaderMaterial({
      uniforms: { uAlbedo: { value: t() }, uNormal: { value: t() }, uAux: { value: t() } }
    }), undefined, undefined, false, { ao, rough: 0.5 }) as unknown as THREE.Material;
    const a = mk(0.4) as never as { colorNode: unknown; userData: { packVals: { u: { uLeafMeanAo: { value: number } } } } };
    const b = mk(0.8) as never as typeof a;
    expect(a.colorNode).toBe(b.colorNode);
    expect(a.userData.packVals.u.uLeafMeanAo.value).toBe(0.4);
    expect(b.userData.packVals.u.uLeafMeanAo.value).toBe(0.8);
  });
  it('B4: the bake grows the row at the row\'s own leafDensity', () => {
    const bake = src('./bakePack.ts');
    expect(bake).toMatch(/sotmAtlasSource\(variant\.seed, variant\.heightM, variant\.leafDensity\)/);
    expect(bake).toMatch(/buildOakPack\(variant\.seed, variant\.heightM, variant\.leafDensity\)/);
  });

  it('12-31: the sun caster really writes crown depth (three drops depth.assign() without toStack())', () => {
    const src = readFileSync(new URL('./impostorMaterialTsl.ts', import.meta.url), 'utf8');
    const sun = src.slice(src.indexOf('export function impostorSunMaterial'), src.indexOf('/** Install the per-draw sync'));
    expect(sun).toMatch(/T\.depth\)\.assign\([^\n]*\.toStack\(\);/);
  });
});
