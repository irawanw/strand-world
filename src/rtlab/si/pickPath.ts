// pickPath.ts - S4: slot-picker sweep, out and back. Each sample moves the camera along +Z and
// calls the one picker; the rows show which tree it selected and at what distance.

export interface PickOptions {
  treeOffset: number[];
  camF: number[];
  pickSlot: (cam: number[]) => void;
  slot: () => number;
  dist: () => number;
  meshDist: () => number;
  sizes: string[];
  result: Record<string, unknown>;
}

export function runPickPath(o: PickOptions): void {
  const rows: Array<Record<string, number | string>> = [];
  const sample = (d: number): void => {
    o.camF[0] = o.treeOffset[0]!; o.camF[2] = o.treeOffset[2]! + d;
    o.pickSlot(o.camF);
    const t = o.slot();
    rows.push({ d, slot: t, size: t < 0 ? '-' : o.sizes[t]!,
      dist: Number(o.dist().toFixed(1)), meshDist: o.meshDist() });
  };
  for (let d = 0; d <= 60; d += 10) sample(d);
  for (let d = 60; d >= 0; d -= 10) sample(d);
  o.result.pickPath = rows;
  console.error('[C12] pickPath', JSON.stringify(rows));
}
