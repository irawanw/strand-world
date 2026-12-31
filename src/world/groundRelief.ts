/* groundRelief.ts - the CPU side of the ONE near-ground relief field (user 12-28).
 * Purpose: build the 32x32 two-channel table the GPU samples (render/tsl/
 * groundReliefTsl.ts) and answer the same field on the CPU for seating trees.
 * Inputs: world x/z (metres); optional ground y + sea level for the beach gate.
 * Outputs: the RGBA8 table (R = octave 0, G = octave 1) and relief metres.
 * Invariants: the CPU reads the SAME quantised bytes the GPU filters, bilinear with
 * wrap and texel centres at (i + 0.5) / N, so both sides agree to the byte.
 * How to change safely: amplitudes, periods and layers live in GROUND_RELIEF_V1. */
import { smoothstep } from '../core/math';
import { GROUND_RELIEF_V1 } from '../config/terrain';
import { soilDipCpu } from './groundSoil';
import { HUMMOCK_LAYERS, HUMMOCK_N } from './hummockTable';

const N = HUMMOCK_N;

function decode(layer: number): Float32Array {
  const bin = atob(HUMMOCK_LAYERS[layer]!.join(''));
  const out = new Float32Array(N * N);
  for (let i = 0; i < out.length; i++) out[i] = bin.charCodeAt(i) / 255;
  return out;
}

function boxBlur(src: Float32Array): Float32Array {
  const out = new Float32Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let dj = -1; dj <= 1; dj++)
        for (let di = -1; di <= 1; di++) s += src[((j + dj + N) % N) * N + ((i + di + N) % N)]!;
      out[j * N + i] = s / 9;
    }
  return out;
}

/** One octave as bytes: blurred, then stretched so its own min..max is 0..255. */
function octaveBytes(o: (typeof GROUND_RELIEF_V1.octaves)[number]): Uint8Array {
  let v = decode(o.layer);
  for (let k = 0; k < o.blur; k++) v = boxBlur(v);
  let mn = Infinity, mx = -Infinity;
  for (const x of v) { mn = Math.min(mn, x); mx = Math.max(mx, x); }
  const out = new Uint8Array(N * N);
  for (let i = 0; i < v.length; i++) out[i] = Math.round(((v[i]! - mn) / Math.max(mx - mn, 1e-6)) * 255);
  return out;
}

const OCT = GROUND_RELIEF_V1.octaves.map(octaveBytes);

/** The GPU table: RGBA8, R = octave 0, G = octave 1. */
export function reliefTableRgba(): Uint8Array {
  const out = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    out[i * 4] = OCT[0]![i]!;
    out[i * 4 + 1] = OCT[1]![i]!;
    out[i * 4 + 3] = 255;
  }
  return out;
}
export const RELIEF_N = N;

/** Rotated, period-scaled texture coordinate of an octave (the GPU twin's uv). */
export function octaveUv(o: (typeof GROUND_RELIEF_V1.octaves)[number], x: number, z: number): [number, number] {
  const a = (o.rotDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [(c * x - s * z) / o.periodM, (s * x + c * z) / o.periodM];
}

function sampleBytes(t: Uint8Array, u: number, v: number): number {
  const fu = (((u % 1) + 1) % 1) * N - 0.5, fv = (((v % 1) + 1) % 1) * N - 0.5;
  const i0 = Math.floor(fu), j0 = Math.floor(fv), fx = fu - i0, fz = fv - j0;
  const at = (i: number, j: number): number => t[(((j % N) + N) % N) * N + (((i % N) + N) % N)]! / 255;
  return (at(i0, j0) * (1 - fx) + at(i0 + 1, j0) * fx) * (1 - fz) +
    (at(i0, j0 + 1) * (1 - fx) + at(i0 + 1, j0 + 1) * fx) * fz;
}

/** Unfaded relief in metres at x/z (sum of the octaves, each in +-ampM). */
export function reliefRawCpu(x: number, z: number): number {
  let h = soilDipCpu(x, z);
  GROUND_RELIEF_V1.octaves.forEach((o, k) => {
    const [u, v] = octaveUv(o, x, z);
    h += (sampleBytes(OCT[k]!, u, v) * 2 - 1) * o.ampM;
  });
  return h;
}

/** Beach gate: 0 at the sea line, 1 from seaFadeM[1] above it. */
export function reliefSeaGate(groundY: number, seaY: number): number {
  return smoothstep(GROUND_RELIEF_V1.seaFadeM[0], GROUND_RELIEF_V1.seaFadeM[1], groundY - seaY);
}

/** Seat for a trunk or rock: never ABOVE the relief (min with 0), so a tree past the
 * GPU fade (flat ground there) is sunk a little instead of floating. */
export function reliefSeatCpu(x: number, z: number, groundY: number, seaY: number): number {
  return Math.min(reliefRawCpu(x, z), 0) * reliefSeaGate(groundY, seaY);
}

/** Seat for a small ground plant: ON the relief (it is drawn near, where the GPU
 * relief is full), beach-gated like the GPU. */
export function reliefPlantCpu(x: number, z: number, groundY: number, seaY: number): number {
  return reliefRawCpu(x, z) * reliefSeaGate(groundY, seaY);
}
