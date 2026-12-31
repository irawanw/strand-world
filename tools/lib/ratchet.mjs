/* ratchet.mjs - the shrink-only baseline shared by structure_check.mjs and
 * arch_check.mjs. A baseline maps file -> { rule: allowed count }.
 * Invariant: an allowance can only go DOWN; a file or rule not in the baseline is
 *   a violation unless the run is --init (first run) or --adopt <rule> (records one
 *   newly added rule's current counts once). */

/** Violations of `now` (file -> {rule: count}) against `base`. */
export function ratchetErrors(now, base) {
  const errors = [];
  for (const [f, v] of Object.entries(now)) {
    for (const [k, n] of Object.entries(v)) {
      const allowed = base[f]?.[k];
      if (allowed === undefined) errors.push(`${f}: NEW ${k} ${n}`);
      else if (n > allowed) errors.push(`${f}: ${k} grew ${allowed} -> ${n}`);
    }
  }
  return errors;
}

/** The next baseline: every allowance lowered to today's count, nothing added
 * unless `init` (everything) or `adopt` (that one rule). */
export function nextBaseline(now, base, { init = false, adopt = '' } = {}) {
  const next = {};
  for (const [f, v] of Object.entries(now)) {
    const kept = Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => init || k === adopt || base[f]?.[k] !== undefined)
        .map(([k, n]) => [k, base[f]?.[k] === undefined ? n : Math.min(n, base[f][k])])
    );
    if (Object.keys(kept).length) next[f] = kept;
  }
  return next;
}
