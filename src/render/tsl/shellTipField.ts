/* render/tsl/shellTipField.ts - ground shell (`?gShell=1`, `?gFar=1`): the tip field.
 * Purpose: the ground pass (shaders/ground/groundShell.glsl) parallax-marches
 *   THIS texture instead of drawing blades in the shell band: R = blade-tip
 *   height (0..1 of SHELL_H_M), G = per-tuft colour jitter. CONE mode (gShell)
 *   bakes tuft cones on a jittered lattice; STROKE mode (gFar) bakes real
 *   blade strokes - tapered segments sprouting from each tuft - so the marched
 *   silhouette reads as blades, not polka dots (docs/G7_GRASS_DENSE.md).
 * Inputs: the mode flag (pure bake, no world data). Outputs: one wrapping RG8
 *   DataTexture + the world tile size the shader divides world XZ by.
 * Invariants: the bake is deterministic (core/rng `rand`, fixed purposes) -
 *   the same tile every boot, so golden diffs stay honest; the lattice wraps
 *   exactly (CELLS cells per tile); cones stay inside half a cell, strokes
 *   SPLAT across the tile seam via 3x3 wrapped copies - wrap holds at any
 *   length. How to change safely: keep CELLS an integer divisor of N, keep the
 *   format RG8/UnsignedByte (the march reads two channels at a fixed LOD - no
 *   mip, no colour space), and keep the gap floor > 0 (the march needs a hit). */
import * as THREE from 'three';
import { rand } from '../../core/rng';
import { FAR_V1 } from '../../config/grass/far';

/** World metres per texture tile: 128 texels over 1.2 m = ~1 cm per texel. */
export const SHELL_TILE_M = 1.2;
/** The layer's tip height in metres (R = 1 means this high above the ground). */
export const SHELL_H_M = 0.12;
const N = 128;
const CELLS = 16; // tuft lattice: 7.5 cm per cell - the reference tuft spacing

/** The raw RG8 tile (N*N*2 bytes): R = tip height 0..1, G = tuft colour jitter.
 * Split from the texture wrapper so tests read the bytes without three. */
export function bakeShellField(far = false): Uint8Array {
  const cell = N / CELLS;
  const R = cell * 0.48; // influence radius < half a cell: the tile wraps exactly
  // One tuft per lattice cell, jittered inside it (wrapped indices: mod CELLS).
  const tufts: { x: number; y: number; h: number; j: number }[] = [];
  for (let cy = 0; cy < CELLS; cy++) {
    for (let cx = 0; cx < CELLS; cx++) {
      tufts.push({
        x: (cx + 0.15 + 0.7 * rand(0x571c, cx, cy)) * cell,
        y: (cy + 0.15 + 0.7 * rand(0x571d, cx, cy)) * cell,
        h: 0.5 + 0.5 * rand(0x571e, cx, cy),
        j: rand(0x571f, cx, cy)
      });
    }
  }
  const data = new Uint8Array(N * N * 2);
  if (far) {
    bakeStrokes(data, tufts, R);
  } else {
    for (let py = 0; py < N; py++) {
      for (let px = 0; px < N; px++) {
        let h = 0.04; // the gap floor: never quite zero, the march needs a hit
        let j = 0;
        for (const t of tufts) {
          // wrapped distance: the tuft also sits at +-N in both axes
          let best = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              const dx = px - (t.x + ox * N);
              const dy = py - (t.y + oy * N);
              const d2 = dx * dx + dy * dy;
              if (d2 < R * R) {
                const f = 1 - Math.sqrt(d2) / R;
                const cone = t.h * f * f; // a blade tip is a cone, not a plateau
                if (cone > best) best = cone;
              }
            }
          }
          if (best > h) {
            h = best;
            j = t.j;
          }
        }
        const i = (py * N + px) * 2;
        data[i] = Math.round(h * 255);
        data[i + 1] = Math.round(j * 255);
      }
    }
  }
  return data;
}

export function createShellTexture(far = false): THREE.DataTexture {
  const data = bakeShellField(far);
  const tex = new THREE.DataTexture(data, N, N, THREE.RGFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // fixed-LOD fetches: a POM march samples the tile at one height per step,
  // mip levels would blur the tips away at the grazing step distances.
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* STROKE mode: each tuft grows FAR.bladesPerTuft tapered segments (a real
 * blade is ~4.5 cm long and ~3 mm wide at ~107 texels/m, so one stroke spans
 * several texels and crosses its own cell). Height tapers from the tuft's h at
 * the root to h*tipKeepF at the tip, and across the width to zero; the max
 * over all blades is the tip field the POM march reads. */
function bakeStrokes(
  data: Uint8Array,
  tufts: { x: number; y: number; h: number; j: number }[],
  radius: number
): void {
  data.fill(10); // the same 0.04 gap floor as cone mode, every R channel
  const len = FAR_V1.bladeLenF * radius;
  const reach = len + FAR_V1.bladeWidthPx;
  let ti = 0;
  for (const t of tufts) {
    ti++;
    for (let b = 0; b < FAR_V1.bladesPerTuft; b++) {
      const yaw = 2 * Math.PI * rand(0x6f01, ti, b);
      const dx0 = Math.cos(yaw);
      const dy0 = Math.sin(yaw);
      const rx = t.x + (rand(0x6f02, ti, b) - 0.5) * radius * 0.6;
      const ry = t.y + (rand(0x6f03, ti, b) - 0.5) * radius * 0.6;
      // 3x3 wrapped copies: a stroke leaving the tile re-enters on the far side
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          splatBlade(data, t, rx + ox * N, ry + oy * N, dx0, dy0, len, reach);
        }
      }
    }
  }
}

/** One blade stroke: the clipped bounding box of the segment, max-splatted. */
function splatBlade(
  data: Uint8Array,
  t: { h: number; j: number },
  cx: number,
  cy: number,
  dx: number,
  dy: number,
  len: number,
  reach: number
): void {
  const x0 = Math.max(0, Math.floor(cx - reach));
  const x1 = Math.min(N - 1, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach));
  const y1 = Math.min(N - 1, Math.ceil(cy + reach));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      const vx = px - cx;
      const vy = py - cy;
      const u = vx * dx + vy * dy; // along the blade, 0 root .. len tip
      if (u < 0 || u > len) continue;
      const w = FAR_V1.bladeWidthPx * (1 - 0.7 * (u / len)); // tapers to 30 %
      const side = Math.abs(-vx * dy + vy * dx);
      if (side > w) continue;
      const hAlong = t.h * (1 - (1 - FAR_V1.tipKeepF) * (u / len));
      const h = hAlong * (1 - (side / w) * (side / w));
      const i = (py * N + px) * 2;
      const q = Math.round(h * 255);
      if (q > (data[i] ?? 0)) {
        data[i] = q;
        data[i + 1] = Math.round(t.j * 255);
      }
    }
  }
}
