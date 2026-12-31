/* perfBudget.testUtil.ts - the one wall-clock budget knob for the unit suite.
 * Purpose: the same suite runs on this machine and, since 11-06, on the shared
 * RTX 3060 box (`tools/rf.sh check`), where another user's Chrome and 61 vitest
 * workers steal cores: the 200 k-splat bake that measures ~450 ms here measures
 * ~790 ms there. A timing gate that fails for the wrong reason teaches you to
 * ignore it, so every wall-clock assertion scales its budget by
 * `STRAND_TEST_MS_SCALE` (unset or 0 -> 1, i.e. the local gate unchanged).
 * Inputs: none (reads the env at call time). Outputs: the scaled budget in ms.
 * Invariants: it scales BUDGETS, never the work measured, and it is only for
 * wall-clock smoke gates - correctness tests must not use it.
 * How to change safely: keep the default at 1 so a plain `npm run check` gates
 * exactly as before; a tool that runs the suite on a loaded box sets the env.
 * Not collected by vitest (`test.include` matches *.test.ts only). */

/** `baseMs` is the budget on an idle machine; the env var scales it up. */
export function msBudget(baseMs: number): number {
  const scale = Number(process.env.STRAND_TEST_MS_SCALE ?? '1');
  return baseMs * (Number.isFinite(scale) && scale > 0 ? scale : 1);
}
