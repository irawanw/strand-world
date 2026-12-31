// leafRank.ts - S2: the per-instance Morton rank texture for leaf LOD. Each leaf instance row is
// placed in the tree's local cube by a 10-bit Morton code; its rank is the trailing-zero count of
// its sort position. The GPU reads rankTex to decide which LOD level a leaf belongs to.
// Invariants: 0xffffffff means "not a leaf"; the texture buffer is padded to the full row footprint.

export interface LeafRankOptions {
  device: GPUDevice;
  boxes: Float32Array;
  instances: Float32Array;
  trees: Array<{ bmin: [number, number, number]; bmax: [number, number, number] }>;
  treeOffsets: number[][];
  meshes: Array<{ positions: Float32Array }>;
  leafHalve: number;
  lamDist: boolean;
  lodBias: number;
}

export interface LeafRankData {
  rankTex: GPUTexture;
  bLeafCfgU: GPUBuffer;
  bLeafCfgF: GPUBuffer;
  leafMesh: number;
  leafCentre: number[];
  nRows: number;
  rankTexW: number;
  rankTexH: number;
  rankData: Uint32Array;
}

const morton3 = (x: number, y: number, z: number): number => {
  const p = (v: number): number => { let r = 0; for (let b = 0; b < 10; b++) r |= ((v >> b) & 1) << (3 * b); return r; };
  return (p(x) | (p(y) << 1) | (p(z) << 2)) >>> 0;
};

/** Debug: CPU vs GPU rank histogram and first-8 pairs for tree 2 (M1b). */
export async function logLeafRankCheck(d: GPUDevice, o: LeafRankData,
  instances: Float32Array, mesh: number, nRows: number): Promise<void> {
  const hist = new Array(12).fill(0);
  const pairs: Array<[number, number]> = [];
  for (let ix = 0; ix < nRows; ix++) {
    const off = ix * 36, mu = new Uint32Array(instances.buffer, off * 4 + 128, 4);
    if (mu[1] !== mesh || mu[2] !== 2) continue;
    const r = o.rankData[ix]!;
    hist[Math.min(11, r)]!++;
    if (pairs.length < 8) pairs.push([ix, r]);
  }
  console.error('[M1b] CPU tree2 rank hist 0..8', JSON.stringify(hist.slice(0, 9)),
    'ge9', hist.slice(9).reduce((a, b) => a + b!, 0), 'first8', JSON.stringify(pairs));
  const rb = d.createBuffer({ size: o.rankTexW * o.rankTexH * 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = d.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: o.rankTex }, { buffer: rb, bytesPerRow: o.rankTexW * 4 }, [o.rankTexW, o.rankTexH]);
  d.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const gr = new Uint32Array(rb.getMappedRange().slice(0));
  rb.unmap();
  const gpairs: Array<[number, number]> = [];
  for (const [ix] of pairs) gpairs.push([ix, gr[ix]!]);
  console.error('[M1b] GPU tree2 first8', JSON.stringify(gpairs), 'mismatch', gpairs.some(([ix, r], j) => r !== pairs[j]![1]));
  rb.destroy();
}

export function buildLeafRank(o: LeafRankOptions): LeafRankData {
  const d = o.device;
  const leafMesh = o.meshes.length - 1; // -1 for the I2a impostor-only pack
  const lp = o.meshes[leafMesh]?.positions ?? new Float32Array(0);
  const leafCentre = [0, 0, 0];
  const nv = lp.length / 3;
  for (let i = 0; i < lp.length; i += 3) {
    leafCentre[0]! += lp[i]!; leafCentre[1]! += lp[i + 1]!; leafCentre[2]! += lp[i + 2]!;
  }
  if (nv > 0) for (let k = 0; k < 3; k++) leafCentre[k]! /= nv;
  const nRows = o.instances.length / 36;
  const rankTexW = 1024, rankTexH = Math.ceil(nRows / rankTexW);
  const rankData = new Uint32Array(rankTexW * rankTexH).fill(0xffffffff);
  for (let ti = 0; ti < o.treeOffsets.length; ti++) {
    const rows: Array<{ ix: number; code: number }> = [];
    const t = o.trees[ti]!;
    for (let ix = 0; ix < nRows; ix++) {
      const off = ix * 36;
      const mu = new Uint32Array(o.instances.buffer, off * 4 + 128, 4);
      if (mu[1] !== leafMesh || mu[2] !== ti) continue;
      const cw = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        cw[k] = o.instances[off + 16 + k]! * leafCentre[0]! + o.instances[off + 20 + k]! * leafCentre[1]! +
          o.instances[off + 24 + k]! * leafCentre[2]! + o.instances[off + 28 + k]!;
      }
      const q = (k: number): number => Math.max(0, Math.min(1023, Math.floor((cw[k]! - t.bmin[k]! - o.treeOffsets[ti]![k]!) /
        Math.max(1e-3, t.bmax[k]! - t.bmin[k]!) * 1023)));
      rows.push({ ix, code: morton3(q(0), q(1), q(2)) });
    }
    rows.sort((a, b) => a.code - b.code);
    for (let j = 0; j < rows.length; j++) {
      const ctz = j === 0 ? 31 : 31 - Math.clz32(j & -j);
      rankData[rows[j]!.ix] = Math.min(31, ctz);
    }
  }
  const rankTex = d.createTexture({ size: [rankTexW, rankTexH], format: 'r32uint',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC });
  d.queue.writeTexture({ texture: rankTex }, rankData, { bytesPerRow: rankTexW * 4, rowsPerImage: rankTexH }, [rankTexW, rankTexH]);
  const bLeafCfgU = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bLeafCfgF = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(bLeafCfgU, 0, new Uint32Array([o.leafHalve < 0 ? 0xffffffff : o.leafHalve, leafMesh, rankTexW, o.lamDist ? 1 : 0]));
  // MS2F.3: confirm the AUTO distance ladder for slot trees (0xffffffff / w=0 -> per-instance lam).
  console.error('[MS2F] leafCfgU', JSON.stringify({ auto: o.leafHalve < 0, lamDist: o.lamDist ? 1 : 0 }));
  d.queue.writeBuffer(bLeafCfgF, 0, new Float32Array([leafCentre[0]!, leafCentre[1]!, leafCentre[2]!, o.lodBias]));
  console.error('[M1] leafHalve', o.leafHalve, 'leafMesh', leafMesh, 'nRows', nRows, 'texH', rankTexH, 'centre', leafCentre.map((v) => +v.toFixed(3)));
  void o.boxes;
  return { rankTex, bLeafCfgU, bLeafCfgF, leafMesh, leafCentre, nRows, rankTexW, rankTexH, rankData };
}
