/* noiseTsl.ts — the ground's procedural fields as TSL nodes (WG2a).
 * Purpose: the WebGPU twins of `gNoise`, `groundMacro`, `biomeShift` and `ragged`
 * from `shaders/lib/macro.glsl` + `lib/splat.glsl` + `lib/ground.glsl`. The stored-mean
 * far ground is ENTIRELY these fields (the rule blend's colours times the macro swing),
 * so they must agree with the GLSL path bit for bit where it matters: the lattice hash
 * is the shared integer hash (`hashTsl.ts`), never a sin-hash (TRACKER the sin-hash
 * degenerated at world-scale arguments and drew the vista's facets).
 * Inputs: world XZ nodes (metres), a lattice period, the four fray amplitudes.
 * Outputs: `gNoise` in [0,1), `groundMacro` -> vec4 (swing, dry, warp.xy), `biomeShift`
 * in [0,1], `ragged` in [-1,1].
 * Invariants: NO `%`/`mod` node on a possibly-negative value - WGSL's `%` truncates
 * while GLSL's `mod` floors, so every floored remainder here is `x - y*floor(x/y)`
 * (see `flooredMod`). The macro field's octaves, matrix and constants are macro.glsl's.
 * How to change safely: change both files in one commit; judge with the vista pair on
 * the 3060 (a different lattice shows as a moved patchwork, which the eye catches). */
import { Fn, float, floor, fract, max, mix, sin, vec2, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { hash12Tsl, hash22Tsl } from './hashTsl';

const TAU = 6.28318530718;

/** GLSL `mod` (floored), built from floor so WGSL and GLSL agree on negatives. */
export const flooredMod = (x: Node<'float'>, y: Node<'float'>): Node<'float'> =>
  x.sub(y.mul(floor(x.div(y))));

/* Fn-wrapped for the same reason as hash22Tsl: the terrain fragment calls it ~12 times
 * and an inline graph would repeat the four hash calls and the mix tree at every call. */
const gNoiseFn = Fn(
  ([p]: [Node<'vec2'>]) => {
    const i = floor(p);
    const f = fract(p);
    const s = f.mul(f).mul(vec2(3).sub(f.mul(2))); // f*f*(3-2f)
    const a = hash22Tsl(i).x;
    const b = hash22Tsl(i.add(vec2(1, 0))).x;
    const c = hash22Tsl(i.add(vec2(0, 1))).x;
    const d = hash22Tsl(i.add(vec2(1, 1))).x;
    return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
  },
  { p: 'vec2', return: 'float' }
);

/** `gNoise`: smooth value noise on the shared integer hash (macro.glsl). */
export function gNoiseTsl(p: Node<'vec2'>): Node<'float'> {
  return gNoiseFn(p);
}

/** `splatWarpS(p)`: the rule slope's border warp (splat.glsl; three sine octaves). */
export function splatWarpSTsl(p: Node<'vec2'>): Node<'float'> {
  const a = sin(p.x.mul(0.8).add(p.y.mul(0.6)).div(480).mul(TAU));
  const b = sin(p.x.mul(-0.55).add(p.y.mul(0.84)).div(190).mul(TAU));
  const c = sin(p.x.mul(0.98).sub(p.y.mul(0.2)).div(80).mul(TAU));
  return a.add(b.mul(0.55)).add(c.mul(0.3)).div(1.85);
}

/** `splatWarpH(p)`: the same warp for the rule height (splat.glsl). */
export function splatWarpHTsl(p: Node<'vec2'>): Node<'float'> {
  const a = sin(p.x.mul(-0.72).add(p.y.mul(0.69)).div(600).mul(TAU));
  const b = sin(p.x.mul(0.35).add(p.y.mul(0.94)).div(240).mul(TAU));
  const c = sin(p.x.mul(-0.91).sub(p.y.mul(0.41)).div(110).mul(TAU));
  return a.add(b.mul(0.55)).add(c.mul(0.3)).div(1.85);
}

/** `biomeShift(p, periodM)` -> [0,1] (ground.glsl; period is a 2-vector of metres). */
export function biomeShiftTsl(p: Node<'vec2'>, periodM: Node<'vec2'>): Node<'float'> {
  const a = sin(p.x.mul(0.6).add(p.y.mul(0.8)).mul(TAU).div(periodM.x));
  const b = sin(p.x.mul(-0.87).add(p.y.mul(0.5)).mul(TAU).div(periodM.y));
  return a.add(b.mul(0.5)).div(3).add(0.5);
}

/** `groundMacro(xz)` -> vec4 (swing, dry, warp.xy), macro.glsl's five octaves. */
const groundMacroFn = Fn(
  ([xz, macro]: [Node<'vec2'>, Node<'vec3'>]) => {
  const q0 = xz.div(max(macro.y, 1));
  const warp = vec2(gNoiseTsl(q0.mul(0.7).add(5.2)), gNoiseTsl(q0.mul(0.7).add(11.9))).sub(0.5);
  let q = q0.add(warp.mul(1.6));
  let f: Node<'float'> = float(0);
  let amp = 0.5;
  let tot = 0;
  for (let o = 0; o < 5; o++) {
    f = f.add(gNoiseTsl(q).mul(amp));
    tot += amp;
    // mat2(1.6, 1.2, -1.2, 1.6) * q + 3.7, written out (TSL mat2 column order would
    // need a Matrix2; two dots are the same two multiplies)
    q = vec2(q.x.mul(1.6).add(q.y.mul(-1.2)), q.x.mul(1.2).add(q.y.mul(1.6))).add(3.7);
    amp *= 0.55;
  }
  const dry = gNoiseTsl(xz.div(max(macro.z.mul(4), 1)).add(23.1)).sub(0.5);
    return vec4(f.div(tot).sub(0.5), dry, warp.x, warp.y);
  },
  { xz: 'vec2', macroU: 'vec3', return: 'vec4' }
);

export function groundMacroTsl(xz: Node<'vec2'>, macro: Node<'vec3'>): Node<'vec4'> {
  return groundMacroFn(xz, macro);
}

/** The fray hash of splat.glsl: integer arithmetic on the lattice cell, in [0,1). */
function raggedHash(i: Node<'vec2'>): Node<'float'> {
  const n = flooredMod(i.x.mul(3).add(i.y.mul(5)), float(2048));
  const s = flooredMod(n.mul(n), float(4194304));
  const m = flooredMod(s.mul(0.25).add(n.mul(37)), float(4096));
  return flooredMod(m.mul(0.618034), float(1));
}

/** Smooth value noise on the ragged hash; `p` in lattice units. */
const raggedLatticeFn = Fn(
  ([p]: [Node<'vec2'>]) => {
    const i = floor(p);
    const f0 = fract(p);
    const f = f0.mul(f0).mul(vec2(3).sub(f0.mul(2)));
    const a = raggedHash(i);
    const b = raggedHash(i.add(vec2(1, 0)));
    const c = raggedHash(i.add(vec2(0, 1)));
    const d = raggedHash(i.add(vec2(1, 1)));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  },
  { p: 'vec2', return: 'float' }
);

const raggedLattice = (p: Node<'vec2'>): Node<'float'> => raggedLatticeFn(p);

/** `grassClump(xz)` (lib/hash.glsl): value noise on the INTEGER hash, the field the
 * grass floor's dry/wet patches come from. Its GLSL twin is hash12-based on purpose -
 * the sin-hash degenerated at world-scale arguments - so the hash here must be hash12. */
const grassClumpFn = Fn(
  ([xz]: [Node<'vec2'>]) => {
    const i = floor(xz);
    const f0 = fract(xz);
    const f = f0.mul(f0).mul(vec2(3).sub(f0.mul(2)));
    const a = hash12Tsl(i);
    const b = hash12Tsl(i.add(vec2(1, 0)));
    const c = hash12Tsl(i.add(vec2(0, 1)));
    const d = hash12Tsl(i.add(vec2(1, 1)));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  },
  { xz: 'vec2', return: 'float' }
);
export const grassClumpTsl = (xz: Node<'vec2'>): Node<'float'> => grassClumpFn(xz);

/** `ragged(xz, offM)` -> [-1,1]: the two-octave fray on a rule input (splat.glsl). */
const raggedFn = Fn(
  ([xz, offM, nearM, farM]: [
    Node<'vec2'>,
    Node<'float'>,
    Node<'float'>,
    Node<'float'>,
  ]) => {
    const o = vec2(offM, offM);
    const near = raggedLattice(xz.add(o).div(max(nearM, 1)));
    const far = raggedLattice(xz.add(o).div(max(farM, 1)));
    return near.mul(0.6666667).add(far.mul(0.3333333)).mul(2).sub(1);
  },
  { xz: 'vec2', offM: 'float', nearM: 'float', farM: 'float', return: 'float' }
);

export function raggedTsl(
  xz: Node<'vec2'>,
  offM: number,
  nearM: Node<'float'>,
  farM: Node<'float'>
): Node<'float'> {
  return raggedFn(xz, float(offM), nearM, farM);
}
