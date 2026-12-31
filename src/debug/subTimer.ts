/* subTimer.ts - opt-in named sub-timers inside one system (`?prof=1` only).
 * Purpose: frameProfile times whole systems; this splits one (user 12-29 walk fps: the tree
 *   system was 24.5 ms/frame) into named parts, accumulated on window.__SUBT = { name: [ms, n] }.
 * Inputs: urlParam('prof'). Outputs: subT(name, t0) adds performance.now() - t0 under `name`.
 * Invariants: disabled -> subOn is false and callers skip the clock reads entirely.
 * How to change safely: names are free-form; the bench divides ms by the frame count. */
import { urlParam } from '../core/urlQuery';

export const subOn = urlParam('prof') === '1';
const acc: Record<string, [number, number]> = {};
if (subOn) (globalThis as unknown as { __SUBT?: unknown }).__SUBT = acc;

/** Add the time since t0 to `name`; returns now (chain the next part from it). */
export function subT(name: string, t0: number): number {
  const t = performance.now();
  const a = (acc[name] ??= [0, 0]);
  a[0] += t - t0; a[1]++;
  return t;
}

/** Add a plain value (a count) to `name` (same accumulator; the bench reads [sum, n]). */
export function subAdd(name: string, v: number): void {
  const a = (acc[name] ??= [0, 0]);
  a[0] += v; a[1]++;
}
