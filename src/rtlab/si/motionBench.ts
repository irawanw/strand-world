// motionBench.ts - S4: continuous walk-to-hero bench. Steps the camera WS metres at a time from
// W0 to W1, carries TAA history like a real walk, records the mean RGB change in the centre box
// (a pop is a spike over its neighbours) and saves a plate every WP metres.

export interface WalkOptions {
  treeOffset: number[];
  startM: number; endM: number; stepM: number; plateEveryM: number; pitchDeg: number;
  width: number; height: number;
  camF: number[];
  pickSlot: (cam: number[]) => void;
  step: (f: number, stillN: number, prevG?: Float32Array) => Promise<Float32Array>;
  finish: (f: number) => Promise<string>;
  plates: string[];
  result: Record<string, unknown>;
  budgetSlot: () => number;
  fadeA: () => number;
}

export async function runWalkPath(o: WalkOptions): Promise<{ stepMs: number; plate: string }> {
  const rows: Array<Record<string, number>> = [];
  let prevGpu: Float32Array | undefined, prevPx: Uint8Array | null = null;
  const x0 = Math.floor(o.width * 0.2), x1 = Math.ceil(o.width * 0.8);
  const y0 = Math.floor(o.height * 0.05), y1 = Math.ceil(o.height * 0.95);
  const nSteps = Math.round((o.startM - o.endM) / o.stepM);
  for (let k = 0; k <= nSteps; k++) {
    const dd = o.startM - k * o.stepM;
    o.camF[0] = o.treeOffset[0]!; o.camF[1] = 1.7;
    o.camF[2] = o.treeOffset[2]! + dd; o.camF[3] = 0; o.camF[4] = o.pitchDeg;
    o.pickSlot(o.camF);
    prevGpu = await o.step(k, 0, prevGpu);
    const png = await o.finish(k);
    const bin = atob(png), cur = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) cur[i] = bin.charCodeAt(i);
    let sum = 0, n = 0;
    if (prevPx && prevPx.length === cur.length) {
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        const q = (y * o.width + x) * 4;
        sum += Math.abs(cur[q]! - prevPx[q]!) + Math.abs(cur[q + 1]! - prevPx[q + 1]!) + Math.abs(cur[q + 2]! - prevPx[q + 2]!);
        n += 3;
      }
    }
    prevPx = cur;
    if (Math.abs(dd / o.plateEveryM - Math.round(dd / o.plateEveryM)) < 1e-6) o.plates.push(png);
    rows.push({ d: Number(dd.toFixed(2)), slot: o.budgetSlot(), a: Number(o.fadeA().toFixed(3)), mad: n ? Number((sum / n).toFixed(3)) : 0 });
  }
  o.result.walkRows = rows;
  console.error('[N1c] walkPath', JSON.stringify(rows));
  return { stepMs: 0, plate: o.plates[0] ?? '' };
}
