// slotPicker.ts - M2: the hero-slot picker. Hysteresis keeps the current tree through the fade
// band and a wider facing cone; otherwise the nearest eligible tree wins. All selection state
// lives in FrameState, so this is a pure function of (state, cam, scene metrics).

import type { FrameState } from './frameState';

export interface PickScene {
  trunkXZ: number[][];
  boxDist: (ti: number, x: number, z: number, y?: number) => number;
  budget: { budget: number; fadeBand: number; keepSlackDeg: number; coneSlackDeg: number; hysteresis: number; fadeMs: number };
  width: number;
  height: number;
}

export function pickSlot(state: FrameState, cam: number[], s: PickScene): void {
  const yaw = cam[3]! * Math.PI / 180;
  const fx = Math.sin(yaw), fz = -Math.cos(yaw);
  const halfFov = Math.atan(Math.tan(30 * Math.PI / 180) * (s.width / s.height)) * 180 / Math.PI;
  const ang = s.trunkXZ.map((p) => {
    const dx = p[0]! - cam[0]!, dz = p[1]! - cam[2]!;
    return Math.acos(Math.max(-1, Math.min(1, (dx * fx + dz * fz) / Math.max(1e-6, Math.hypot(dx, dz))))) * 180 / Math.PI;
  });
  const d = s.trunkXZ.map((_, i) => s.boxDist(i, cam[0]!, cam[2]!, cam[1]!));
  state.budgetAngle = state.budgetSlot >= 0 ? ang[state.budgetSlot]! : 0;
  if (s.budget.budget <= 0) {
    state.budgetSlot = -1; state.budgetDist = Infinity; state.budgetMD = 0; state.budgetAngle = 0;
    return;
  }
  if (state.budgetSlot >= 0 && d[state.budgetSlot]! <= state.treeMD[state.budgetSlot]! + s.budget.fadeBand &&
      (ang[state.budgetSlot]! <= halfFov + s.budget.keepSlackDeg || d[state.budgetSlot]! <= 0)) {
    state.budgetDist = d[state.budgetSlot]!;
    state.budgetMD = state.treeMD[state.budgetSlot]!;
    return;
  }
  const cand = d.map((v, i) => ({ i, v })).filter((c) =>
    c.v <= state.treeMD[c.i]! + s.budget.fadeBand - s.budget.hysteresis &&
    (ang[c.i]! <= halfFov + s.budget.coneSlackDeg || c.v <= 0)).sort((a, b) => a.v - b.v);
  if (cand.length) {
    state.budgetSlot = cand[0]!.i; state.budgetDist = cand[0]!.v;
    state.budgetMD = state.treeMD[state.budgetSlot]!; state.budgetAngle = ang[state.budgetSlot]!;
  } else {
    state.budgetSlot = -1; state.budgetDist = Infinity; state.budgetMD = 0; state.budgetAngle = 0;
  }
}
