/* slopeNormals.ts - terrain normals of a wrapped square of heights (core/wrap.ts), as bytes.
 * Purpose: far trees take the light of the ground they stand on (render/tsl/slopeKeyTsl.ts reads them).
 * Inputs: n x n heights, metres a texel. Outputs: RGBA8: x, z, y mapped from -1..1 to 0..255, then 255.
 * Invariants: pure; the texel beyond a border is the one on the other side.
 * How to change safely: keep this encoding and the TSL decode together. */
export function slopeNormalBytes(hs: Float32Array, n: number, cellM: number): Uint8Array {
  const data = new Uint8Array(n * n * 4), byte = (v: number): number => Math.round((v * 0.5 + 0.5) * 255);
  for (let j = 0; j < n; j++) {
    const up = ((j + n - 1) % n) * n, down = ((j + 1) % n) * n;
    for (let i = 0; i < n; i++) {
      const dx = (hs[j * n + ((i + 1) % n)]! - hs[j * n + ((i + n - 1) % n)]!) / (2 * cellM);
      const dz = (hs[down + i]! - hs[up + i]!) / (2 * cellM), il = 1 / Math.sqrt(dx * dx + dz * dz + 1);
      data.set([byte(-dx * il), byte(-dz * il), byte(il), 255], (j * n + i) * 4);
    }
  }
  return data;
}
