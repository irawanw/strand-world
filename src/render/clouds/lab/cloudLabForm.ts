/* cloudLabForm.ts - procedural shell build for Cloud Lab clouds.
 * Purpose: splat the seeded ellipsoid scaffold (112 x 80 x 112 distance field)
 * that the field bake samples, ported from Cloud Lab engine/forms.mjs (MIT,
 * Copyright (c) 2026 Lovis Odin). Pure and deterministic: no three.js.
 * Inputs: a Cloud Lab family id and an unsigned seed.
 * Outputs: the R8 form bytes, the 3 noise offsets and the ellipsoid lobes.
 * Invariants: the same inputs produce byte-identical form data on every box;
 * the shader's `offset` uniform is this build's offset, not a random shader value.
 * How to change safely: keep the generators in step with cloudLabCatalog's span
 * and centre; changing them changes the world's form for a given seed. */
import { CLOUD_LAB_CLOUDS, CLOUD_LAB_FORM_GRID, type CloudLabFamily } from './cloudLabCatalog';

export interface CloudLabForm {
  data: Uint8Array;
  offset: [number, number, number];
  lobes: Float32Array;
}

type Puff = (x: number, y: number, z: number, rx: number, ry: number, rz: number, k?: number) => void;
interface RecipeArgs {
  puff: Puff;
  rand: () => number;
  jitter: (amount: number) => number;
}
type Recipe = (args: RecipeArgs) => void;

export function generator(seed: number): () => number {
  let n = seed >>> 0;
  return (): number => {
    n = (n + 0x6d2b79f5) >>> 0;
    let v = Math.imul(n ^ (n >>> 15), 1 | n);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

/** The scaffold grid dimensions: width, height, depth. */
export const CLOUD_LAB_GRID = CLOUD_LAB_FORM_GRID;

function scaffold(cloud: (typeof CLOUD_LAB_CLOUDS)[CloudLabFamily]): {
  data: Uint8Array;
  puff: Puff;
  lobes: number[];
} {
  const [nx, ny, nz] = CLOUD_LAB_GRID;
  const data = new Uint8Array(nx * ny * nz);
  const lobes: number[] = [];
  const sx = nx / cloud.span[0];
  const sy = ny / cloud.span[1];
  const sz = nz / cloud.span[2];
  const puff: Puff = (x, y, z, rx, ry, rz, k = 0.095): void => {
    lobes.push(x, y, z, rx, ry, rz, k);
    const r = Math.min(rx, ry, rz);
    const gain = 127.5 / 0.84;
    const rel = 1 + Math.min(0.86, 0.49 / r);
    const cx = x * sx + nx * 0.5 - 0.5;
    const cy = (y - cloud.centre) * sy + ny * 0.5 - 0.5;
    const cz = z * sz + nz * 0.5 - 0.5;
    const ax = rx * sx;
    const ay = ry * sy;
    const az = rz * sz;
    const x0 = Math.max(0, Math.floor(cx - ax * rel));
    const x1 = Math.min(nx, Math.ceil(cx + ax * rel) + 1);
    const y0 = Math.max(0, Math.floor(cy - ay * rel));
    const y1 = Math.min(ny, Math.ceil(cy + ay * rel) + 1);
    const z0 = Math.max(0, Math.floor(cz - az * rel));
    const z1 = Math.min(nz, Math.ceil(cz + az * rel) + 1);
    const width = k * gain;
    for (let l = z0; l < z1; l++) {
      const dz = ((l - cz) / az) ** 2;
      for (let j = y0; j < y1; j++) {
        const d = dz + ((j - cy) / ay) ** 2;
        if (d > rel * rel) continue;
        let i = (l * ny + j) * nx + x0;
        for (let m = x0; m < x1; m++, i++) {
          const dist = d + ((m - cx) / ax) ** 2;
          if (dist > rel * rel) continue;
          const v = 127.5 + gain * r * (1 - Math.sqrt(dist));
          const b = data[i] ?? 0;
          const t = Math.max(0, width - Math.abs(b - v));
          data[i] = Math.min(255, Math.max(v, b) + (0.25 * t * t) / width + 0.5);
        }
      }
    }
  };
  return { data, puff, lobes };
}

function cumulus({ puff, rand, jitter }: RecipeArgs): void {
  const tilt = jitter(0.17);
  const crown = jitter(0.42);
  const head = (x: number, y: number, z: number, r: number, h: number, d: number, n: number): void => {
    puff(x, y, z, r, h, d);
    for (let i = 0; i < n; i++) {
      const a = rand() * Math.PI * 2;
      const v = rand() * 1.44 - 0.52;
      const u = Math.sqrt(1 - v * v);
      const size = 0.19 + rand() * 0.34;
      const spread = 1 - size * 0.67 + rand() * 0.23;
      const b = r * size;
      puff(
        x + r * spread * u * Math.cos(a),
        y + h * v * spread,
        z + d * u * Math.sin(a) * spread,
        b,
        b * (0.78 + rand() * 0.51),
        b * (0.84 + rand() * 0.3),
        0.063
      );
    }
  };
  puff(0, 0.48, 0.05, 2.9, 0.63, 1.63);
  for (let i = 0; i < 23; i++) {
    const x = jitter(3.12);
    const r = 0.38 + rand() * 0.65;
    const z = jitter(1.35) * Math.sqrt(1 - (x / 3.5) ** 2);
    puff(x, 0.32 + rand() * 0.28, z, r * 1.33, 0.36 + r * 0.25, r * 0.96);
  }
  const heads: readonly (readonly [number, number, number, number, number, number, number])[] = [
    [-2.47, 0.84, 0.07, 0.83, 0.68, 0.83, 13],
    [-1.84, 1.27, 0.35, 0.85, 0.84, 0.89, 12],
    [-1.25, 1.18, -0.61, 0.77, 0.9, 0.83, 13],
    [-0.72, 1.87, 0.11, 1.16, 1.46, 1.15, 19],
    [-0.58, 3, 0.22, 1.02, 1.12, 0.97, 18],
    [0.47, 1.85, 0.43, 1.27, 1.54, 1.34, 18],
    [0.75, 2.78, 0.53, 0.86, 0.91, 0.98, 15],
    [0.17, 1.21, -1.03, 1.03, 1.14, 0.89, 17],
    [1.51, 1.5, -0.44, 1.06, 1.11, 0.96, 17],
    [2.3, 1, 0.3, 0.88, 0.89, 0.72, 14],
    [3.1, 0.6, 0.25, 0.62, 0.48, 0.57, 8],
  ];
  for (const [x, y, z, r, h, d, n] of heads) {
    const s = 1 + jitter(0.135);
    head(
      x + jitter(0.23) + tilt * y,
      y + jitter(0.15) + crown * Math.max(0, y - 1) * 0.5,
      z + jitter(0.26),
      r * s,
      h * s,
      d * s,
      n
    );
  }
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2;
    const b = 0.16 + 0.43 * rand();
    puff(3.57 * Math.cos(a) + jitter(0.46), rand() * 0.76, 1.92 * Math.sin(a) + jitter(0.32), b, 0.47 * b, b * 0.7);
  }
}

function cumulonimbus({ puff, rand, jitter }: RecipeArgs): void {
  const shear = 0.86 + jitter(0.58);
  puff(-0.72, 0.91, 0, 5.08, 1.19, 3.02);
  for (let i = 0; i < 34; i++) {
    const x = jitter(4.6);
    const z = jitter(1.96);
    const h = 0.75 + rand() ** 2 * 3.57;
    puff(x, 0.61 * h, z, 0.72 + rand(), 0.63 * h, 0.67 + rand());
  }
  for (let i = 0; i < 17; i++) {
    const a = i * 2.399;
    const w = rand() * 2.37;
    const x = -1.9 + w * Math.cos(a);
    const z = w * Math.sin(a);
    const h = 8.69 - w * 0.84 + jitter(1.26);
    const r = 1.03 + jitter(0.34);
    puff(x + shear * 0.5, h * 0.51, z, r, h * 0.51, r);
    for (let j = 0; j < 14; j++) {
      const y = 1.06 + rand() * (h - 0.72);
      const b = 0.46 + rand() * 0.69;
      puff(x + shear * y * 0.137 + jitter(r), y, z + jitter(r), b, b * 1.21, b, 0.17);
    }
  }
  puff(0.67, 8.3, 0.49, 7.12, 1.07, 3.6, 0.2);
  for (let i = 0; i < 26; i++) {
    const x = jitter(5.86) + 0.78;
    const r = rand() * 0.91 + 0.53;
    puff(x, 8.26 + jitter(0.42), jitter(2.18), r * 2, r * 0.58, r, 0.14);
  }
  puff(-1.33, 9.03, -0.35, 2.3, 1.23, 1.74);
}

function cirrus({ puff, rand, jitter }: RecipeArgs): void {
  for (let i = 0; i < 17; i++) {
    const x = jitter(4.1);
    const y = 3 + jitter(1.51);
    const z = jitter(4.2);
    const l = 2.24 + rand() * 3.7;
    puff(x, y, z, l, 0.27 + rand() * 0.24, 0.57 + rand() * 1.51);
    puff(x - l * 0.64, y - 0.04, z, l * 0.62, 0.24, 0.6);
  }
}

function lenticular({ puff, rand, jitter }: RecipeArgs): void {
  const layers = 4 + Math.floor(2 * rand());
  const shift = jitter(0.62);
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const r = 4.2 - t * 1.17 + 0.79 * Math.sin(t * 4.64) + jitter(0.31);
    const y = 1.02 + 2.41 * t;
    const x = shift * (i - 1) + jitter(0.28);
    puff(x, y, jitter(0.24), r, 0.25 + (1 - t) * 0.16, r * 0.67);
    puff(x + 0.12, y - 0.12, jitter(0.15), r * 0.84, 0.21, r * 0.56);
  }
}

function mammatus({ puff, rand, jitter }: RecipeArgs): void {
  puff(0, 4.23, 1.44, 8.82, 1.1, 7.42);
  for (let j = -3; j <= 6; j++) {
    for (let i = -5; i <= 5; i++) {
      const x = 1.57 * (i + 0.5 * (j & 1)) + jitter(0.34);
      const z = j * 1.42 + jitter(0.39);
      if (Math.hypot(x * 0.93, z - 1.7) > 7.95 + jitter(0.8)) continue;
      const r = 0.7 + rand() * 0.4;
      const h = 1.17 + rand() * 1.09 + 0.18 * Math.sin(i * 0.9 + j * 0.64);
      puff(x, 3.29 + jitter(0.23), z, r, h, r * 0.96, 0.14);
      if (rand() < 0.32) puff(x + 0.57, 3.18, z - 0.51, r * 0.58, h * 0.78, r * 0.52, 0.15);
    }
  }
}

/** Rounded groups of puffs on a loose, shaken triangle grid, big and small, with open sky between:
 * no rows, no common direction (puffs longer one way merge into parallel rolls). */
function stratocumulus({ puff, rand, jitter }: RecipeArgs): void {
  for (let j = -5; j <= 5; j++) {
    for (let i = -5; i <= 5; i++) {
      if (rand() < 0.14) continue;
      const cx = (i + 0.5 * (j & 1)) * 2.45 + jitter(0.85);
      const cz = j * 2.2 + jitter(0.85);
      const size = 0.6 + 0.75 * rand() ** 1.5;
      const turn = rand() * Math.PI;
      const n = 4 + Math.floor(rand() * 5);
      for (let k = 0; k < n; k++) {
        const a = k * 2.399 + turn;
        const out = size * 1.25 * Math.sqrt(k / n) * (0.8 + 0.4 * rand());
        const r = size * (0.95 - 0.45 * (k / n)) * (0.85 + 0.3 * rand());
        const squash = 0.9 + 0.2 * rand();
        puff(cx + out * Math.cos(a), 0.8 + 0.22 * (size - out) + jitter(0.1), cz + out * Math.sin(a), r * squash, 0.56 * r, r / squash, 0.14);
      }
    }
  }
}

function supercell({ puff, rand, jitter }: RecipeArgs): void {
  puff(-0.53, 3.7, 0, 3.9, 3, 3.7);
  puff(0.24, 6.3, 0.34, 8.64, 1.45, 6.23);
  puff(-1.21, 1.23, -0.6, 2.07, 1.14, 1.86);
  for (let i = 0; i < 90; i++) {
    const a = i * 0.37;
    const h = 0.5 + rand() * 5.32;
    const w = 1.19 + h * 0.9 + jitter(0.43);
    const b = 0.51 + rand() * 1.04;
    puff(-1 + h * 0.22 + Math.cos(a) * w, h, Math.sin(a) * w * 0.83, b * 1.36, b * 0.53, b * 1.23, 0.12);
  }
  for (let i = 0; i < 22; i++) {
    const a = i * 0.22;
    puff(-0.48 + 2.97 * Math.cos(a), 1.15 + jitter(0.43), 2.67 * Math.sin(a), 0.77, 0.46 + rand() * 0.51, 0.81);
  }
}

/** Towers of different height on shared flat bases, with gaps of clear sky: a group left, one tower beside the
 * middle, small ones, and a leaning one far right (seen from the south side they stand mirrored). */
function bank({ puff, rand, jitter }: RecipeArgs): void {
  const tower = (x: number, wide: number, top: number, lean: number): void => {
    puff(x, 0.5, 0, wide, 0.42, 1.5, 0.2);
    const n = 9 + Math.round(top * 7);
    for (let i = 0; i < n; i++) {
      const h = ((i + rand()) / n) ** 1.25, r = (0.95 - 0.5 * h) * (0.55 + 0.5 * rand()) * (0.6 + 0.16 * top);
      const out = wide * (1 - h) ** 0.8;
      puff(x + jitter(out) + lean * h, 0.55 + top * h * (0.75 + 0.25 * rand()), jitter(1.3 * (1 - 0.5 * h)), r * 1.15, r, r * 1.1, 0.14);
    }
  };
  for (const [x, wide, top, lean] of [[11.5, 2.2, 2, 0.4], [8.6, 2.4, 2.8, 0.7], [6, 1.5, 2.1, 0.5], [3.6, 1.5, 2, 0.3], [2.6, 0.9, 3.5, 0.5],
    [-4.8, 1, 1.2, 0.2], [-7.4, 1.6, 2, -0.8], [-10.2, 0.6, 1.4, -0.3], [-13.2, 1.9, 2.1, -1.2], [-15, 1.1, 3.4, -1.4], [18.5, 1.8, 0.8, 0.2]] as const)
    tower(x, wide, top, lean);
}

function sea({ puff, rand, jitter }: RecipeArgs): void {
  for (let i = 0; i < 138; i++) {
    const x = jitter(12);
    const z = jitter(12);
    const r = 0.34 + rand() * 1.42;
    const h = 0.52 + rand() ** 3 * 1.74;
    puff(x, 1.05, z, r, h, r, 0.21);
    puff(x + 0.59, 1.08 + h * 0.35, z + 0.34, r * 0.61, h * 0.59, r * 0.6);
  }
}

const recipes: Readonly<Record<CloudLabFamily, Recipe>> = {
  cumulus,
  cumulonimbus,
  cirrus,
  lenticular,
  mammatus,
  stratocumulus,
  supercell,
  sea,
  bank,
};

export function buildForm(id: CloudLabFamily, seed: number): CloudLabForm {
  const rand = generator(seed);
  const jitter = (amount: number): number => (2 * rand() - 1) * amount;
  const { data, puff, lobes } = scaffold(CLOUD_LAB_CLOUDS[id]);
  const offset: [number, number, number] = [rand(), rand(), rand()];
  recipes[id]({ puff, rand, jitter });
  return { data, offset, lobes: Float32Array.from(lobes) };
}
