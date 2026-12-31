/* seaDepthProbe.ts - harness/debug readback of the sea's depth field.
 *
 * Purpose: the sea's depth readback for the lens-patch hunt, moved out of the
 * The CPU twin of `depthSample` (shaders/lib/sea.glsl) run against the TEXTURE
 * BYTES actually uploaded - not the bake source - so a wrong upload, a centre
 * that does not match the bytes, or a bake that ran on the procedural field
 * all show up here as values the bake would never produce (`__STRAND.seaProbe`);
 * no per-frame cost.
 * Inputs: the sea uniform bag (it holds the two DataTextures and their centres)
 * and the two bake counters.
 * Outputs: a plain JSON object (SeaDepthProbe) for the harness console.
 * Invariants: the fade here is the shader's `smoothstep(0.5, 0.42, m)` and the
 * sampling is LINEAR + ClampToEdge bilinear over the half-float R16F lattice
 * (texel centres at (i+0.5)/n) - the same twin the GPU reads. Change the
 * shader, change both numbers here.
 * How to change safely: debug-only; a wrong probe misleads the lens-patch
 * hunt, so keep it byte-exact against `depthMap.ts`'s upload. */
import * as THREE from 'three';
import { halfToFloat } from '../../core/half';
import type { SeaUniforms } from './seaUniforms';

/** LINEAR + ClampToEdge bilinear over a half-float R16F lattice - the CPU twin
 * of what `texture2D` reads (texel centres at (i+0.5)/n). */
function texelBilinear(data: Uint16Array, n: number, u: number, v: number): number {
  const fu = u * n - 0.5;
  const fv = v * n - 0.5;
  const i0 = Math.floor(fu);
  const j0 = Math.floor(fv);
  const tx = fu - i0;
  const ty = fv - j0;
  const cl = (i: number): number => Math.min(Math.max(i, 0), n - 1);
  const d00 = halfToFloat(data[cl(j0) * n + cl(i0)]!);
  const d10 = halfToFloat(data[cl(j0) * n + cl(i0 + 1)]!);
  const d01 = halfToFloat(data[cl(j0 + 1) * n + cl(i0)]!);
  const d11 = halfToFloat(data[cl(j0 + 1) * n + cl(i0 + 1)]!);
  return (d00 * (1 - tx) + d10 * tx) * (1 - ty) + (d01 * (1 - tx) + d11 * tx) * ty;
}

/** One `depthProbe` answer: the depths the shader would sample at (x, z) plus the
 * window/coarse state that produced them. */
export interface SeaDepthProbe extends Record<string, unknown> {
  fine: number;
  coarse: number;
  mixed: number;
  fadeW: number;
  fineCentre: [number, number];
  fineExtent: number;
  fineN: number;
  coarseExtent: number;
  coarseN: number;
  fineBakes: number;
  coarseBakes: number;
}

export function probeSeaDepth(
  u: SeaUniforms,
  fineBakes: number,
  coarseBakes: number,
  x: number,
  z: number
): SeaDepthProbe {
  const fine = u.uDepthTex.value as THREE.DataTexture;
  const n = fine.image.width as number;
  const ce = u.uDepthCentre.value as THREE.Vector2;
  const ext = u.uDepthExtent.value as number;
  const coarse = u.uWorldDepthTex.value as THREE.DataTexture;
  const cn = coarse.image.width as number;
  const cext = u.uWorldDepthExtent.value as number;
  const fu = ext > 0 ? (x - ce.x) / ext + 0.5 : 0.5;
  const fv = ext > 0 ? (z - ce.y) / ext + 0.5 : 0.5;
  const cu = cext > 0 ? x / cext + 0.5 : 0.5;
  const cv = cext > 0 ? z / cext + 0.5 : 0.5;
  // The window->coarse fade, the shader's smoothstep(0.5, 0.42, m).
  const m = Math.max(Math.abs(fu - 0.5), Math.abs(fv - 0.5));
  const t = Math.min(Math.max((0.5 - m) / 0.08, 0), 1);
  const w = t * t * (3 - 2 * t);
  const fd = texelBilinear(fine.image.data as Uint16Array, n, fu, fv);
  const cd = texelBilinear(coarse.image.data as Uint16Array, cn, cu, cv);
  return {
    fine: +fd.toFixed(3),
    coarse: +cd.toFixed(3),
    mixed: +(cd * (1 - w) + fd * w).toFixed(3),
    fadeW: +w.toFixed(3),
    fineCentre: [+ce.x.toFixed(1), +ce.y.toFixed(1)],
    fineExtent: ext,
    fineN: n,
    coarseExtent: cext,
    coarseN: cn,
    fineBakes,
    coarseBakes
  };
}
