/* plotArgs.mjs - the flags every habitat plot tool takes, parsed in one place.
 *
 * Purpose: the habitat tools (tools/hab_heads.mjs, tools/hab_rocks.mjs, ...) all
 * open with the same four questions - which seed, which ground centre, how large
 * a square around it, and what else - and `structure_check`'s dupBlocks rule
 * rightly refuses to let that block be written twice. This file owns the shape of
 * the command line; a tool adds its own flags through the returned `arg`.
 *
 * Inputs: `process.argv`, read directly. Outputs: { arg, seed, cx, cz, square }.
 *
 * Invariants: the defaults are the H5 meadowSlope plot (seed 7, the composition
 * square), so a bare `node tools/hab_*.mjs` measures the plot the sheets are
 * reviewed on. Values are returned as numbers, with the centre split into cx, cz.
 *
 * How to change safely: add a flag by reading it from `arg` in the tool, not by
 * growing this file with feature-specific keys. */
/* the plot the sheets are reviewed on, in ONE object: a tool that passes only
 * `{ square: 60 }` used to REPLACE the whole default set, so `seed` came back
 * `undefined`, `Number('undefined')` was NaN, and the tool measured a world with
 * NaN as its seed - a different world from the one the bench boots (?seed=7).
 * Every rock, ground height and camera string it printed was from that other
 * world, which is how an R2c camera ended up under the sea. Merging makes a
 * partial default set mean what it looks like it means. */
const PLOT = { centre: '-1821,-4037', square: 80, seed: 7 };

export function plotArgs(defaults = PLOT) {
  const d = { ...PLOT, ...defaults };
  const argv = process.argv.slice(2);
  const arg = (k, v) => {
    const i = argv.indexOf('--' + k);
    return i >= 0 ? argv[i + 1] : v;
  };
  const [cx, cz] = arg('centre', d.centre).split(',').map(Number);
  const square = Number(arg('square', String(d.square)));
  return {
    arg,
    seed: Number(arg('seed', String(d.seed))),
    cx,
    cz,
    square: Number.isFinite(square) ? square : PLOT.square
  };
}
