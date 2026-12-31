// liveHud.ts - S4: the one-line live HUD. Shows the nearest/hero tree distance, budget slot,
// GPU pass timings, pass counters, CPU breakdown, fps guard scale and the camera pose.

export interface HudOptions {
  trees: Array<{ bmin: [number, number, number]; bmax: [number, number, number] }>;
  treeOffsets: number[][]; camF: number[]; hero: number;
  timer: boolean; hudMs: Record<string, number>;
  passCounts: { vis: { calls: number; instances: number; tris: number };
    shadow: { calls: number; instances: number; tris: number }; submitted: number; afterCull: number } | null;
  cpuAcc: Record<string, number>;
  meshScale: number; slot: boolean; rasterSlotOn: boolean;
  budgetSlot: number; budgetDist: number; budgetMd: number; budgetAngle: number;
  treeSize: string[]; width: number; height: number; ss: number; lod: number; fps: number;
}

export function formatHud(o: HudOptions): string {
  let dTxt = '', best = Infinity;
  o.trees.forEach((t, ti) => {
    const off = o.treeOffsets[ti]!, c = o.camF;
    const bx = [0, 1, 2].map((k) => Math.max(t.bmin[k]! + off[k]! - c[k]!, 0, c[k]! - t.bmax[k]! - off[k]!));
    const box = Math.hypot(bx[0]!, bx[1]!, bx[2]!), trunk = Math.hypot(c[0]! - off[0]!, c[2]! - off[2]!);
    const key = o.hero >= 0 ? (ti === o.hero ? -1 : Infinity) : box;
    if (key < best) { best = key; dTxt = `tree ${ti}${ti === o.hero ? ' (mesh)' : ''}: trunk ${trunk.toFixed(1)} m, crown edge ${box.toFixed(1)} m`; }
  });
  const split = o.timer ? ` | GPU vis ${(o.hudMs.vis ?? 0).toFixed(2)} shadow ${(o.hudMs.shadow ?? 0).toFixed(2)} trace ${(o.hudMs.trace ?? 0).toFixed(2)} resolve ${(o.hudMs.resolve ?? 0).toFixed(2)} ms` : ' | GPU timers unavailable';
  const p = o.passCounts;
  const cnt = p ? ` | pass vis ${p.vis.calls}d/${p.vis.instances}i/${p.vis.tris}t shadow ${p.shadow.calls}d/${p.shadow.instances}i/${p.shadow.tris}t cull ${p.submitted}->${p.afterCull}` : '';
  const c = o.cpuAcc, fr = Math.max(1, c.frames ?? 1);
  const cpu = ` | CPU g${(c.globals / fr).toFixed(2)} rE${(c.rasterEnc / fr).toFixed(2)} e${(c.encode / fr).toFixed(2)} c${(c.collect / fr).toFixed(2)} res${(c.resolve / fr).toFixed(2)} raf${(c.raf / fr).toFixed(2)}`;
  const scaleTxt = ` | scale ${o.meshScale.toFixed(2)}`;
  const budgetTxt = ` | ${o.slot ? (o.rasterSlotOn ? 'RASTER' : 'IMPOSTOR') + ' ' : ''}slot ${o.budgetSlot < 0 ? '-' : o.budgetSlot} ${o.budgetSlot < 0 ? '-' : o.treeSize[o.budgetSlot]} d${o.budgetDist.toFixed(1)} md${o.budgetMd} ang${o.budgetAngle.toFixed(0)}`;
  return `${dTxt}${budgetTxt}${scaleTxt}${split}${cnt}${cpu}  |  SI port (WebGPU)  ${o.fps.toFixed(1)} fps  ${o.width}x${o.height} ss${o.ss}  lod ${o.lod} m  cam ${o.camF.slice(0, 3).map((v) => v!.toFixed(1)).join(',')}  [WASD QE, drag, Shift, Z copy view]`;
}
