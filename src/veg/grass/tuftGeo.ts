/* tuftGeo.ts - PT.11 S1: TreeGen grass tufts and meadow patches as plain geometry.
 * Purpose: the near tuft field (20-150 m) draws ONE TreeGen tuft instanced; the far meadow
 *   patch impostor (120-900 m) bakes a size x size m patch of tufts (+ optional forbs).
 * Inputs: a TreeGen grass preset ('meadow' | 'pasture' | 'tussock' | 'sedge'), a seed,
 *   heights in metres. Outputs: BufferGeometry with position / normal / color / uv only.
 * Invariants: deterministic (TreeGen's own seed + core/rng for patch layout); a tuft's
 *   root is at the origin; uv.y is the blade coordinate 0..1 (the tuft wind reads it),
 *   uv.x the tuft phase. In a PATCH, uv is overwritten to (0.5, 0.5): the impostor bake
 *   samples a 1x1 white leaf map and takes the colour from the vertex colour.
 * How to change safely: TreeGen tri cost is (2*steps-1) per blade (quality 'balanced':
 *   6 blades x 3 steps = ~25-30 tris); tuftGeo.test.ts pins the budget. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { grassGeometry } from 'treegen-grass';
import { rand } from '../../core/rng';

export type TuftPreset = 'meadow' | 'pasture' | 'tussock' | 'sedge';
const KEEP = ['position', 'normal', 'color', 'uv'] as const;

/** Keep exactly position/normal/color/uv (mergeGeometries needs identical sets). */
function tidy(g: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const k of Object.keys(g.attributes)) if (!(KEEP as readonly string[]).includes(k)) g.deleteAttribute(k);
  return g;
}

/** One TreeGen tuft, root at the origin, deterministic per (preset, seed). */
export function tuftGeometry(preset: TuftPreset, seed: number, heightM: number): THREE.BufferGeometry {
  return tidy(grassGeometry({ preset, seed: seed % 999999, quality: 'balanced', height: heightM }, true));
}

/** A sizeM x sizeM patch (centred on the origin) for the far-patch bake: tufts on a jittered
 * grid at `tuftsPerM2`, each its own TreeGen seed, yaw and +-20 % scale; plus `forbs`
 * (already in metres, root at origin) at `forbsPerM2`. uv is set to (0.5, 0.5). */
export function patchGeometry(preset: TuftPreset, seed: number, sizeM: number, heightM: number,
  tuftsPerM2: number, forbs: readonly THREE.BufferGeometry[] = [], forbsPerM2 = 0): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const n = Math.max(1, Math.round(Math.sqrt(sizeM * sizeM * tuftsPerM2)));
  const cell = sizeM / n, m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const place = (g: THREE.BufferGeometry, x: number, z: number, yaw: number, s: number): void => {
    m.compose(new THREE.Vector3(x, 0, z), q.setFromEuler(e.set(0, yaw, 0)), new THREE.Vector3(s, s, s));
    parts.push(tidy(g).applyMatrix4(m));
  };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const r = (k: number): number => rand(seed, i, j, k);
    const x = -sizeM / 2 + (i + 0.15 + 0.7 * r(1)) * cell, z = -sizeM / 2 + (j + 0.15 + 0.7 * r(2)) * cell;
    place(tuftGeometry(preset, Math.floor(r(3) * 999998), heightM), x, z, r(4) * Math.PI * 2, 0.8 + 0.4 * r(5));
  }
  const nf = forbs.length ? Math.round(sizeM * sizeM * forbsPerM2) : 0;
  for (let k = 0; k < nf; k++) {
    const r = (c: number): number => rand(seed + 7919, k, c);
    const src = forbs[Math.floor(r(1) * forbs.length)]!.clone();
    if (!src.getAttribute('color')) { // forbs without vertex colour read white x the bake's leaf map
      const c = new Float32Array(src.getAttribute('position').count * 3).fill(1);
      src.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    if (!src.getAttribute('uv')) src.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(src.getAttribute('position').count * 2), 2));
    if (!src.getAttribute('normal')) src.computeVertexNormals();
    place(src, (r(2) - 0.5) * sizeM * 0.9, (r(3) - 0.5) * sizeM * 0.9, r(4) * Math.PI * 2, 0.85 + 0.3 * r(5));
  }
  // mergeGeometries needs one index type: promote every part to Uint32.
  for (const g of parts) if (g.index && !(g.index.array instanceof Uint32Array)) g.setIndex(new THREE.BufferAttribute(new Uint32Array(g.index.array), 1));
  const out = mergeGeometries(parts, false);
  if (!out) throw new Error('patchGeometry: merge failed (attribute sets differ)');
  for (const g of parts) g.dispose();
  const uv = out.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, 0.5);
  out.computeBoundingBox(); out.computeBoundingSphere();
  return out;
}
