/* rng.ts - the only randomness source in the project.
 * Purpose: hash-based counter PRNG (xm32-style finalizer). Every call is a
 * pure function of (seed, ints...), so any system can regenerate the exact
 * same value later without carrying state - what deterministic chunk
 * generation and pose-independent scatter need.
 * Outputs: rand() in [0,1); rngStream() closure consuming a counter over a
 * (seed, purpose, x, z) domain; hashString() for domain-separation tags.
 * Invariants: identical inputs -> identical outputs forever (never change the
 * mixer once worlds are saved/shots baselined); streams for different
 * (purpose,x,z) never overlap because n is mixed per call.
 * How to change safely: add new purposes as new strings; bumping the mixer
 * silently changes every existing world. */

const UINT32 = 4294967296;

/** Murmur3 fmix32 finalizer: full 32-bit avalanche. */
function finalizer(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

function mixInt(h: number, v: number): number {
  return finalizer(h ^ finalizer(v | 0));
}

/** Uniform [0,1) from (seed, ints...). Arity participates in the hash. */
export function rand(seed: number, ...ints: number[]): number {
  let h = finalizer(seed | 0);
  for (const v of ints) h = mixInt(h, v);
  h = mixInt(h, ints.length);
  return h / UINT32;
}

/** FNV-1a 32-bit; turns a purpose tag into an int domain coordinate. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  }
  return h >>> 0;
}

/** Sequential stream for one (purpose, x, z) site, e.g. grass blades in a tile. */
export function rngStream(seed: number, purpose: string, x: number, z: number): () => number {
  const p = hashString(purpose);
  let n = 0;
  return () => {
    n += 1;
    return rand(seed, p, x, z, n);
  };
}
