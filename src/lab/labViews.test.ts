/* labViews.test.ts - a lab view is measured from the plant, so distance and aim are exact. */
import { describe, expect, it } from 'vitest';
import { LAB_FOV_DEG, LAB_VIEWS, labCameraPose } from './labViews';

describe('labCameraPose', () => {
  it('looks at the head and fits frameM across the frame', () => {
    for (const view of Object.values(LAB_VIEWS)) {
      const { pos, look } = labCameraPose(view, 0.2);
      // a view may aim BELOW the head (the leaf view aims at the rosette)
      expect(look[1]).toBe(view.lookYM ?? 0.2);
      const dist = Math.hypot(pos[0] - look[0], pos[1] - look[1], pos[2] - look[2]);
      const frame = 2 * dist * Math.tan((LAB_FOV_DEG * Math.PI) / 360);
      expect(frame).toBeCloseTo(view.frameM, 6);
    }
  });
});
