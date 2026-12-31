// frameState.ts - S5: the single mutable per-frame state. One object holds every slot/fade/raster
// selector and the derived arrays that step() reads and writes, so step() becomes a pure function
// of (scene, gpu, state, f, stillN, prevG) instead of a closure over ~20 scattered locals.

export type FadePhase = 'none' | 'out' | 'in';

export interface FrameState {
  budgetSlot: number;
  budgetDist: number;
  budgetMD: number;
  budgetAngle: number;
  rasterSlotOn: boolean;
  lastRasterTree: number;
  rasterTree: number;
  renderTree: number;
  fadePhase: FadePhase;
  fadeStart: number;
  fadeAT: number;
  fadeA: number;
  fadeOutFrom: number;
  treeMD: number[];
  treeA: Float32Array;
  treeAT: Float32Array;
  treeAD: Float32Array;
  woodX: Float32Array;
  woodSel: { perLevel: number[]; drawnTris: number; submittedTris: number };
}

export interface FrameStateInit {
  baseMD: number[];
  treeA: Float32Array;
  treeAT: Float32Array;
  treeAD: Float32Array;
  woodX: Float32Array;
  woodSel: { perLevel: number[]; drawnTris: number; submittedTris: number };
}

export function makeFrameState(o: FrameStateInit): FrameState {
  return {
    budgetSlot: -1, budgetDist: Infinity, budgetMD: 0, budgetAngle: 0,
    rasterSlotOn: true, lastRasterTree: -2, rasterTree: -1, renderTree: -1,
    fadePhase: 'none', fadeStart: 0, fadeAT: 1, fadeA: 0, fadeOutFrom: -1,
    treeMD: o.baseMD.slice(), treeA: o.treeA, treeAT: o.treeAT, treeAD: o.treeAD,
    woodX: o.woodX, woodSel: o.woodSel,
  };
}
