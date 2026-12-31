// occStat.ts - S4: optional visibility-buffer coverage probe. Reads the hero vis texture back and
// reports how many submitted instances/triangles actually produced a pixel. Debug only.

export interface OccOptions {
  device: GPUDevice;
  visTex: GPUTexture;
  width: number; height: number;
  instances: Float32Array;
  heroByMesh: Map<number, number[]>;
  triCount: number[];
  result: Record<string, unknown>;
}

export async function probeOcc(o: OccOptions): Promise<void> {
  const d = o.device;
  const row = Math.ceil((o.width * 8) / 256) * 256;
  const rb = d.createBuffer({ size: row * o.height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const enc = d.createCommandEncoder();
  enc.copyTextureToBuffer({ texture: o.visTex }, { buffer: rb, bytesPerRow: row, rowsPerImage: o.height }, [o.width, o.height]);
  d.queue.submit([enc.finish()]);
  await rb.mapAsync(GPUMapMode.READ);
  const vv = new Uint32Array(rb.getMappedRange().slice(0)); rb.unmap();
  const seen = new Set<number>();
  for (let y = 0; y < o.height; y++) for (let x = 0; x < o.width; x++) {
    const i = y * row / 4 + x * 2, id = vv[i]!;
    if (id > 0) seen.add(id - 1);
  }
  const trisOf = (ix: number): number => {
    const m = new Uint32Array(o.instances.buffer, ix * 144 + 128, 4)[1]!;
    return o.triCount[m] || 0;
  };
  let drawnTris = 0, visTris = 0;
  for (const l of o.heroByMesh.values()) for (const ix of l) {
    const t = trisOf(ix); drawnTris += t;
    if (seen.has(ix)) visTris += t;
  }
  const st = { drawnInstances: [...o.heroByMesh.values()].reduce((n, l) => n + l.length, 0),
    visibleInstances: seen.size, drawnTris, visibleTris: visTris };
  o.result.occStat = st;
  console.error('[C10A] occStat', JSON.stringify(st));
}
