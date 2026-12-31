/* slopeNormals.ts - pure CPU bake of the far-tree terrain normal field.
 * Shared by the render TSL texture wrapper (render/tsl/slopeKeyTsl.ts) and the PT
 * worker, so the 1024^2 bake (4 MB RGBA8, ~16 m texels over the 16 km DEM) runs
 * off the main thread in the existing PT worker job that already builds the same
 * height field for the oak sites. Encoding: r = nx, g = nz, b = ny, a = 1, the
 * world-space unit normal of the height field at each texel centre. */
export interface SlopeNormalBake {
  n: number;
  data: Uint8Array;
  ms: number;
}

/** Bake the normal field from heightAt over [minX,minZ,maxX,maxZ], n texels a side. */
export function bakeSlopeNormals(heightAt: (x: number, z: number) => number,
  minX: number, minZ: number, maxX: number, maxZ: number, n = 1024): SlopeNormalBake {
  const t0 = performance.now();
  const hs = new Float32Array(n * n);
  // Texel centres (i + 0.5) / n align with the DataTexture's linear sampler; a
  // corner-sampled grid would shift every normal by half a 16 m texel.
  const sx = (maxX - minX) / n, sz = (maxZ - minZ) / n;
  for (let j = 0; j < n; j++) {
    const z = minZ + (j + 0.5) * sz;
    for (let i = 0; i < n; i++) hs[j * n + i] = heightAt(minX + (i + 0.5) * sx, z);
  }
  const data = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++) {
    const jm = Math.max(0, j - 1), jp = Math.min(n - 1, j + 1);
    for (let i = 0; i < n; i++) {
      const im = Math.max(0, i - 1), ip = Math.min(n - 1, i + 1);
      const dhdx = (hs[j * n + ip]! - hs[j * n + im]!) / ((ip - im) * sx);
      const dhdz = (hs[jp * n + i]! - hs[jm * n + i]!) / ((jp - jm) * sz);
      const il = 1 / Math.sqrt(dhdx * dhdx + dhdz * dhdz + 1);
      const nx = -dhdx * il, nz = -dhdz * il, ny = il;
      const o = (j * n + i) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  return { n, data, ms: performance.now() - t0 };
}
