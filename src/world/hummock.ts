/* hummock.ts - GROUND-V2 B3 REDO: CPU twin of the scanned 5 m hummock field.
 * Purpose: seat grass, forb and PT bases on the SAME hummocks the terrain vertex
 * shader displaces, so blades neither float above hollows nor bury in crests.
 * Inputs: world x/z (metres), a live material layer id (MATERIALS_V1 order) or
 * the splat's ranked layer weights; config amplitudes in config/materials.ts.
 * Outputs: signed hummock height in metres.
 * Invariants: reads the 32x32 B-channel table baked from detail.webp by
 * tools/bake_hummock_table.py; bilinear with RepeatWrapping over
 * GROUND_BUMP_V1.periodM, matching the GPU DataArrayTexture sample. No three.js,
 * no Math.random, no procedural noise.
 * How to change safely: re-bake hummockTable.ts if the material pack changes. */
import { smoothstep } from '../core/math';
import { GROUND_BUMP_V1 } from '../config/terrain';
import { MATERIALS_V1 } from '../config/materials';
import { HUMMOCK_LAYERS, HUMMOCK_N } from './hummockTable';

/** Decode the base64 uint8 rows once, into [0,1] float samples. */
const TABLE: Float32Array[] = HUMMOCK_LAYERS.map((row) => {
  const bin = atob(row.join(''));
  const out = new Float32Array(HUMMOCK_N * HUMMOCK_N);
  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(i) / 255;
  return out;
});

const wrap = (v: number): number => ((v % 1) + 1) % 1;

/** One layer's scanned B-channel height in [0,1] at world x/z, bilinear + wrap. */
export function hummockSampleCpu(x: number, z: number, layer: number): number {
  const data = TABLE[Math.min(Math.max(0, layer | 0), TABLE.length - 1)]!;
  const u = wrap(x / GROUND_BUMP_V1.periodM) * HUMMOCK_N - 0.5;
  const v = wrap(z / GROUND_BUMP_V1.periodM) * HUMMOCK_N - 0.5;
  const i0 = Math.floor(u), j0 = Math.floor(v);
  const fx = u - i0, fz = v - j0;
  const at = (i: number, j: number): number =>
    data[(((j % HUMMOCK_N) + HUMMOCK_N) % HUMMOCK_N) * HUMMOCK_N +
      (((i % HUMMOCK_N) + HUMMOCK_N) % HUMMOCK_N)]!;
  return (at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx) * (1 - fz) +
    (at(i0, j0 + 1) * (1 - fx) + at(i0 + 1, j0 + 1) * fx) * fz;
}

/** Shore SDF gate, CPU twin of `shoreHummockGateTsl` in render/tsl/terrainBumpTsl.
 * `sdfM` is the signed distance to the coast in metres, POSITIVE offshore
 * (lib/shore.glsl); 0 seaward and on the waterline, 1 by shoreFadeM inland. */
export function shoreHummockGate(sdfM: number): number {
  return smoothstep(0, GROUND_BUMP_V1.shoreBandM, -sdfM);
}

/** Layer-weighted signed hummock height in metres (the CPU twin of
 * hummockHeightTsl over the splat's ranked top-4 weights). `sdfM` defaults to
 * deep inland (-1e4) for workers without a live shore bake. */
export function hummockWeightedCpu(
  x: number,
  z: number,
  weights: readonly { layer: number; weight: number }[],
  sdfM = -1e4
): number {
  let h = 0, wsum = 0;
  for (const s of weights) {
    if (s.weight <= 0 || s.layer >= MATERIALS_V1.length) continue;
    const amp = MATERIALS_V1[s.layer]?.dispAmpM ?? 0;
    h += (hummockSampleCpu(x, z, s.layer) - 0.5) * amp * s.weight;
    wsum += s.weight;
  }
  return (wsum > 1e-4 ? h / wsum : 0) * shoreHummockGate(sdfM);
}

/** Dominant-layer hummock height in metres, for plant placements that carry only
 * a layer id (no full splat weights). */
export function hummockAtCpu(x: number, z: number, layer = 0, sdfM = -1e4): number {
  return (hummockSampleCpu(x, z, layer) - 0.5) *
    (MATERIALS_V1[layer]?.dispAmpM ?? 0) * shoreHummockGate(sdfM);
}
