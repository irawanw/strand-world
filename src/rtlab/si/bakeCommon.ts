// bakeCommon.ts - X8 step 2: the bake constants and buffer helpers shared by the rtlab bake
// page (bakeMain.ts) and the game-device bake (bakeAtlases.ts). One copy so a knob moved here
// moves both bakes together. SI flags: grid 12, ss 3, imp-res <= 448, texel 0.055 m.
export const BAKE = {
  grid: 12, ss: 3, maxRes: 448, texelM: 0.055, aoRays: 6, visRays: 12, aoRange: 1.5
} as const;

export function bakeResFor(radiusM: number, heightM: number): number {
  const lodScale = Math.max(0.25, Math.min(1.2, heightM / 16));
  const v = Math.round(2 * radiusM / (BAKE.texelM * Math.max(lodScale, 0.35)));
  return Math.max(32, Math.min(BAKE.maxRes, Math.ceil(v / 32) * 32));
}

export function mkBuffer(d: GPUDevice, data: ArrayBufferView, usage: GPUBufferUsageFlags): GPUBuffer {
  const b = d.createBuffer({ size: Math.max(16, Math.ceil(data.byteLength / 4) * 4),
    usage: usage | GPUBufferUsage.COPY_DST });
  d.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  return b;
}

/** BLAS boxes then TLAS boxes, in the layout bake.wgsl reads (pc.p1 = box base of the TLAS). */
export function boxWithTlas(acc: { boxes: Float32Array; tlasBoxes: Float32Array }): Float32Array {
  const all = new Float32Array(acc.boxes.length + acc.tlasBoxes.length);
  all.set(acc.boxes, 0); all.set(acc.tlasBoxes, acc.boxes.length); return all;
}
