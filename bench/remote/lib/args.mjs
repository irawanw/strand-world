/* args.mjs — argv lookup shared by the 3060-side harness scripts.
 * Purpose: one definition of "read the value after --name", so every bench and
 * probe script parses flags the same way and a missing flag falls back to its
 * documented default instead of silently reading the next flag as a value.
 * Inputs: the raw `process.argv.slice(2)` array plus a flag name and default.
 * Outputs: `flag()` returns the string value or the default; `hasFlag()` returns
 * whether a bare switch is present.
 * Invariants: call sites pass either dashed (`--pose`) or bare (`pose`) names;
 * a flag with no following token yields the default, never `undefined`.
 * How to change safely: add helpers here, not per-script parsers; keep the
 * dashed/bare equivalence because both call styles exist. */

/** Value after `--name` (or `name`); `dflt` when the flag is absent or last. */
export function flag(argv, name, dflt) {
  const key = name.startsWith('--') ? name : `--${name}`;
  const i = argv.indexOf(key);
  if (i < 0 || i + 1 >= argv.length) return dflt;
  return argv[i + 1];
}

/** True when a bare switch (e.g. `--shots`) is present. */
export function hasFlag(argv, name) {
  const key = name.startsWith('--') ? name : `--${name}`;
  return argv.includes(key);
}
