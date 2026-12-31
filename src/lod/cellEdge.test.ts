/* cellEdge.test.ts - the cell join/leave hysteresis (src/lod/cellEdge.ts).
 * What it pins: the band answers `wasIn`, and a camera that walks out of the field
 * and back does not make a cell flicker. The flicker is the bug this whole step
 * exists to remove (docs/arch/P0_BASELINE.md 2), so a rule that reintroduces it
 * must fail here. */
import { describe, expect, it } from 'vitest';
import { cellIn } from './cellEdge';

const EDGE = 200;
const MARGIN = 8;

describe('cellIn', () => {
  it('joins inside the edge and leaves past edge + margin', () => {
    expect(cellIn(false, 100, EDGE, MARGIN)).toBe(true);
    expect(cellIn(true, 100, EDGE, MARGIN)).toBe(true);
    expect(cellIn(true, EDGE + MARGIN + 1, EDGE, MARGIN)).toBe(false);
    expect(cellIn(false, EDGE + MARGIN + 1, EDGE, MARGIN)).toBe(false);
  });
  it('inside the band [edge, edge + margin] the answer is wasIn', () => {
    for (let d = EDGE; d <= EDGE + MARGIN; d += 0.5) {
      expect(cellIn(true, d, EDGE, MARGIN)).toBe(true);
      expect(cellIn(false, d, EDGE, MARGIN)).toBe(false);
    }
  });
  it('a camera pacing inside the band never flickers the cell', () => {
    // one cell, seen at distances that wander across the band but never past it
    const path = [195, 201, 205, 208, 204, 199, 206, 207.5, 202, 196];
    let inSet = false;
    let flips = 0;
    let prev = inSet;
    for (const d of path) {
      inSet = cellIn(inSet, d, EDGE, MARGIN);
      if (inSet !== prev) flips++;
      prev = inSet;
    }
    // it joined once, at 195 (< edge), and the whole rest of the path is inside the band
    expect(inSet).toBe(true);
    expect(flips).toBe(1);
  });
  it('walking out and back costs exactly one leave and one re-join', () => {
    const path = [205, 210, 215, 209, 205, 199, 195];
    let inSet = true; // the cell was drawn before the camera started moving away
    let joins = 0;
    let leaves = 0;
    let prev = inSet;
    for (const d of path) {
      inSet = cellIn(inSet, d, EDGE, MARGIN);
      if (inSet && !prev) joins++;
      else if (!inSet && prev) leaves++;
      prev = inSet;
    }
    expect({ joins, leaves }).toEqual({ joins: 1, leaves: 1 });
  });
  it('a cell that walked past the margin is out and stays out inside the band', () => {
    expect(cellIn(true, EDGE + MARGIN + 0.5, EDGE, MARGIN)).toBe(false);
    expect(cellIn(false, EDGE + 1, EDGE, MARGIN)).toBe(false);
  });
  it('a margin of 0 is the plain edge test', () => {
    expect(cellIn(true, EDGE + 0.5, EDGE, 0)).toBe(false);
    expect(cellIn(true, EDGE, EDGE, 0)).toBe(true);
  });
});
