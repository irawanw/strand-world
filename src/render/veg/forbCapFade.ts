/* forbCapFade.ts - the flower field's far fade follows the instance cap.
 *
 * Why (user report "sudden flower popup when walk"): at c1 the field fills
 * FORBS_V1.window.maxInstances (1900) well inside fade.farM, and
 * forbSystem.fillInstances then drops the farthest WHOLE cell at full size - a
 * cell of flowers blinks in or out every time the walk reorders the cells. The
 * grow window's far end therefore ends `marginM` inside the first cell the cap
 * cut, so every plant the cap can drop has already shrunk to nothing.
 *
 * Inputs: the current far end, the cut distance (Infinity = nothing cut), dt,
 * the configured fade and the margin. Output: the next far end (pure, tested).
 * It moves IN fast (the cap cuts now) and OUT slowly (re-grow, never a jump);
 * with no cut it rests at fade.farM, so an uncapped field draws as before. */

export interface CapFadeCfg {
  farFootM: number;
  farM: number;
  marginM: number;
  /** m/s while the window shrinks / grows back */
  inRate: number;
  outRate: number;
  /** the window never closes nearer than this */
  minM: number;
}

export function capFadeStep(farEff: number, capD: number, dt: number, c: CapFadeCfg): number {
  const target = Math.max(c.minM, Math.min(c.farM, capD - c.marginM));
  const step = (target < farEff ? c.inRate : c.outRate) * Math.min(dt, 0.1);
  return target < farEff ? Math.max(target, farEff - step) : Math.min(target, farEff + step);
}

/** The (foot, far) pair for uFarFade: the shrink band keeps its configured width. */
export function capFadeWindow(farEff: number, c: CapFadeCfg): [number, number] {
  return [Math.max(1, farEff - (c.farM - c.farFootM)), farEff];
}

/** One frame of the cap fade for forbSystem: margin = 2 cells (a cell's plants sit up
 * to ~1.5 cellM from the corner its d2 is measured to); writes uFarFade, returns the
 * next far end. */
export function applyCapFade(
  farEff: number, capD: number, dt: number, fade: { farFootM: number; farM: number }, cellM: number,
  uFarFade: { set(x: number, y: number): unknown }
): number {
  const c: CapFadeCfg = { farFootM: fade.farFootM, farM: fade.farM, marginM: 2 * cellM, inRate: 12, outRate: 2, minM: 4 };
  const next = capFadeStep(farEff, capD, dt, c);
  const [foot, far] = capFadeWindow(next, c);
  uFarFade.set(foot, far);
  return next;
}
