// woodSelect.ts - S3: per-frame continuous wood LOD. For one tree, project each wood group's
// geometric error to pixels, then pick a fractional level between L0..L2 and write the whole
// per-tree array to bWoodLodX. The fraction also drives the raster dither so the transition fades.

type WoodSel = { perLevel: number[]; drawnTris: number; submittedTris: number };

export interface WoodSelectOptions {
  device: GPUDevice;
  woodLod: { groups: Array<{ center: number[]; radius: number; levels: Array<{ errorM: number; triCount: number }> }>; totalTris: number } | null;
  heroByTree: Map<number, Map<number, number[]>>;
  instances: Float32Array;
  camF: number[];
  height: number;
  force: number;
  buffer: GPUBuffer;
  x: Float32Array;
  groups: number;
  sel: WoodSel;
  result: Record<string, unknown>;
  /** forest mesh slot transform of a tree (forestSlots.ts), applied after the part's own otw */
  slotOtw?: ((tree: number) => Float32Array) | undefined;
}

/** s * otw for column-major 4x4 matrices (otw itself when there is no slot). */
function slottedOtw(s: Float32Array | undefined, otw: Float32Array): Float32Array {
  if (!s) return otw;
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += s[k * 4 + r]! * otw[c * 4 + k]!;
    out[c * 4 + r] = v;
  }
  return out;
}

export function selectWoodLevels(o: WoodSelectOptions, tree: number, f: number): void {
  const { woodLod: wl } = o;
  if (!wl || tree < 0) return;
  // MS2F: slot s draws lab-tree variant s%4's mesh at slot s's transform. K=1 leaves s==variant.
  const variant = o.slotOtw ? tree % 4 : tree;
  const ix = o.heroByTree.get(variant)?.get(2)?.[0];
  if (ix === undefined) return;
  // world transform of the wood part (column-major): its own otw, moved by its mesh slot if any
  const m = slottedOtw(o.slotOtw?.(tree), o.instances.subarray(ix * 36 + 16, ix * 36 + 32)), ob = 0;
  const sc = Math.max(Math.hypot(m[ob]!, m[ob + 1]!, m[ob + 2]!),
    Math.hypot(m[ob + 4]!, m[ob + 5]!, m[ob + 6]!), Math.hypot(m[ob + 8]!, m[ob + 9]!, m[ob + 10]!));
  const tanHalf = Math.tan(30 * Math.PI / 180);
  const per = [0, 0, 0];
  let drawn = 0;
  for (let gi = 0; gi < wl.groups.length; gi++) {
    const gp = wl.groups[gi]!;
    const cx = m[ob]! * gp.center[0]! + m[ob + 4]! * gp.center[1]! + m[ob + 8]! * gp.center[2]! + m[ob + 12]!;
    const cy = m[ob + 1]! * gp.center[0]! + m[ob + 5]! * gp.center[1]! + m[ob + 9]! * gp.center[2]! + m[ob + 13]!;
    const cz = m[ob + 2]! * gp.center[0]! + m[ob + 6]! * gp.center[1]! + m[ob + 10]! * gp.center[2]! + m[ob + 14]!;
    const dist = Math.max(0, Math.hypot(o.camF[0]! - cx, o.camF[1]! - cy, o.camF[2]! - cz) - gp.radius * sc);
    const k = o.height / (2 * Math.max(dist, 1e-4) * tanHalf);
    const e1 = Math.max(gp.levels[1]!.errorM, 1e-9), e2 = Math.max(gp.levels[2]!.errorM, 1e-9);
    const le0 = 2 * Math.log(e1) - Math.log(e2), le1 = Math.log(e1), le2 = Math.log(e2);
    const target = -Math.log(k); // log error that projects to exactly 1 px
    let x: number;
    if (o.force >= 0) x = o.force;
    else if (target >= le2) x = 2;
    else if (target <= le0) x = 0;
    else x = target < le1 ? (target - le0) / (le1 - le0) : 1 + (target - le1) / (le2 - le1);
    x = Math.max(0, Math.min(2, x));
    o.x[tree * o.groups + gi] = x;
    const L = Math.min(2, Math.floor(x)), fr = x - L;
    per[L]! += 1 - fr; if (L < 2) per[L + 1]! += fr;
    drawn += gp.levels[L]!.triCount * (1 - fr) + (L < 2 ? gp.levels[L + 1]!.triCount * fr : 0);
  }
  o.device.queue.writeBuffer(o.buffer, 0, o.x.buffer as ArrayBuffer);
  o.sel.perLevel = per.map((v) => Math.round(v));
  o.sel.drawnTris = Math.round(drawn);
  o.sel.submittedTris = wl.totalTris;
  if (f === 0 || f % 30 === 0) console.error('[N1B] select', JSON.stringify({ f, groups: wl.groups.length,
    perLevel: o.sel.perLevel, drawnWoodTris: o.sel.drawnTris, submittedTris: wl.totalTris }));
  o.result.woodLodSel = { f, perLevel: o.sel.perLevel, drawnWoodTris: o.sel.drawnTris, submittedTris: wl.totalTris };
}
