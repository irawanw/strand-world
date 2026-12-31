// slotBench.ts - S4: slot-selection sweep. Jumps between distances, resets TAA history at each
// jump (carrying it made the first frame black), and records the selected slot, raster flag and
// timing. One concept: the mesh-slot bench mode.

export interface SlotBenchOptions {
  treeOffset: number[];
  camF: number[];
  pickSlot: (cam: number[]) => void;
  step: (f: number, stillN: number, prevG?: Float32Array) => Promise<Float32Array>;
  finish: (f: number) => Promise<string>;
  plates: string[];
  slot: () => number;
  rasterOn: () => boolean;
  shadowRenders: () => number;
  treeA: Float32Array;
  say: (s: string) => void;
  result: Record<string, unknown>;
  startedMs: number;
}

export async function runSlotBench(o: SlotBenchOptions): Promise<{ stepMs: number; plate: string }> {
  const dists = [0, 10, 20, 30, 40, 50, 60, 50, 40];
  const rows: Array<Record<string, unknown>> = [];
  for (let k = 0; k < dists.length; k++) {
    o.camF[0] = o.treeOffset[0]!; o.camF[1] = 1.7;
    o.camF[2] = o.treeOffset[2]! + dists[k]!; o.camF[3] = 0; o.camF[4] = 20;
    o.pickSlot(o.camF);
    const t = performance.now();
    await o.step(0, 0, undefined);
    await o.step(1, 0, undefined);
    const ms = (performance.now() - t) / 2;
    o.plates.push(await o.finish(1));
    rows.push({ d: dists[k]!, ox: o.treeOffset[0]!, oz: o.treeOffset[2]!, slot: o.slot(),
      raster: o.rasterOn() ? 1 : 0, stepMs: Number(ms.toFixed(2)), tlasBuilds: 1,
      shadowRenders: o.shadowRenders(),
      treeA: Array.from(o.treeA).map((v) => Number(v.toFixed(3))) });
    o.say(`slotPath ${k} d=${dists[k]} slot=${o.slot()} raster=${o.rasterOn()} stepMs=${ms.toFixed(1)}`);
  }
  o.result.slotPathRows = rows;
  console.error('[C13] slotPath', JSON.stringify(rows));
  return { stepMs: (performance.now() - o.startedMs) / dists.length, plate: o.plates[0] ?? '' };
}
