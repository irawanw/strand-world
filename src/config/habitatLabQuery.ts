/* habitatLabQuery.ts - what a URL says about the habitat lab, and nothing else.
 * It is a sibling of `habitatLab.ts` rather than a part of it for one reason: that
 * file is at the line cap and this contract is a separate concept - a parser, not
 * the lab's state. Splitting it also makes the contract testable without the
 * module's boot-time `window` read (see habitatLab.test.ts).
 * Inputs: a location search string. Outputs: `{ on, name? }`.
 * Invariants: pure; no import of the lab, so no cycle. An empty name is ABSENT,
 * never ''.
 * How to change safely: the shot tools pass `&habitatLab=1&comp=<plot>`, so any
 * key renamed here renames in `tools/golden.mjs --query` and every review URL. */
/** The lab's URL contract, as a pure function so a test can read it.
 *
 * Every review URL and shot tool says `&comp=<plot>` - the COMPOSITION the plot
 * draws is what a reviewer names - while the GUI's preset key is `plot`. Reading
 * only `plot` meant `&comp=meadowSlope` was ignored and the DEFAULT plot was armed
 * instead: a plate of the wrong plot looks exactly like a plate of the right one,
 * which is the worst kind of wrong. Both keys are read, `comp` first.
 * An empty or absent name yields NO name key (not an empty string), so
 * `armHabitatLab` keeps the default and `__HAB.stats().plot.name` prints which
 * plot a plate really is - the mismatch becomes visible on the plate.
 * Inputs: a location search string, with or without the leading '?'.
 * Outputs: `{ on, name? }`. Invariants: pure; nothing is validated here, because
 * an unknown name is the CALLER's default, not an error. */
export function labQueryFrom(search: string): { on: boolean; name?: string } {
  const q = new URLSearchParams(search);
  const name = q.get('comp') ?? q.get('plot');
  const on = q.get('habitatLab') === '1';
  return name === null || name === '' ? { on } : { on, name };
}

/** The path-only arm: `?trail=<composition name>`, no lab (docs/P3_LIVE_PATH.md P3e).
 * A NAME and nothing else - which of the two wins is the caller's precedence
 * question, not this parser's. Absent or empty is null, never ''. */
export function trailQueryFrom(search: string): string | null {
  const t = new URLSearchParams(search).get('trail');
  return t === null || t === '' ? null : t;
}

/** The realism mode (docs/realism/README.md 5): `?real=1` -> true, `?real=0` -> false,
 * absent or empty -> null, so the CALLER's default (`REAL_V1.enabled`) wins. A parser and
 * nothing else - which of the two arms the page is config/realism.ts's question. */
export function realQueryFrom(search: string): boolean | null {
  const v = new URLSearchParams(search).get('real');
  if (v === '1') return true;
  if (v === '0') return false;
  return null;
}

/** The macro rig (docs/realism/R0_baseline.md CP0.4): `?crouch=1` starts the page crouched,
 * anything else (including `?crouch=0`) leaves the stance alone. Parsed here rather than in
 * core/config.ts because that file sits on the structure_check line cap (399 lines) and a
 * line for one more flag would push it over; the parser is the same shape as realQueryFrom. */
export function crouchQueryFrom(search: string): boolean {
  return new URLSearchParams(search).get('crouch') === '1';
}

/** The lab's own seed arm: `?seed=3`. ABSENT is the caller's default, and that has to
 * be a decision, not an accident - `Number(null)` is 0, so the old inline parse made an
 * absent `?seed` open the lab at seed 0 instead of its default (the same class as the
 * `?shs=` shadow bug the planner fixed at 15:39: an absent parameter reads as absent,
 * never as a value). `?seed=0` is still an explicit 0. */
export function labSeedFrom(search: string, fallback: number): number {
  const raw = new URLSearchParams(search).get('seed');
  if (raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n >>> 0 : fallback;
}
