/* labViews.ts - the fixed cameras of the plant lab (lab.html).
 * Purpose: every view is defined from the plant, not from the world, so a shot can
 *   never miss: the head sits at a known point and a view only says how far round,
 *   how high and how wide. There are no coordinates to find.
 * Inputs: a head centre in metres. Outputs: a camera position and look-at point.
 * Units: elevation/azimuth in degrees, frameM = metres of plant across the frame.
 * How to change safely: add a row to LAB_VIEWS; tools/lab_shots.sh shoots every row. */
export interface LabView {
  /** 0 = level with the head, 90 = straight above it */
  readonly elevationDeg: number;
  /** 0 = from +Z, 90 = from +X */
  readonly azimuthDeg: number;
  /** metres of plant across the frame: smaller is closer */
  readonly frameM: number;
  /** look-at shift off the head centre along +X, metres (a petal, not the disc) */
  readonly shiftXM: number;
  /** rotate the azimuth so the camera looks INTO the key light (the back-lit
   * view: a ray floret only glows when the sun is behind the head) */
  readonly followSun?: boolean;
  /** look-at height in metres, OVERRIDING the head's. The leaf view looks at the
   * rosette on the ground; the head sits 40 cm above that and stays out of frame. */
  readonly lookYM?: number;
}

export const LAB_VIEWS: Readonly<Record<string, LabView>> = {
  side: { elevationDeg: 22, azimuthDeg: 20, frameM: 0.115, shiftXM: 0 },
  head: { elevationDeg: 50, azimuthDeg: 200, frameM: 0.115, shiftXM: 0 },
  top: { elevationDeg: 85, azimuthDeg: 0, frameM: 0.115, shiftXM: 0 },
  dome: { elevationDeg: 28, azimuthDeg: 20, frameM: 0.042, shiftXM: 0 },
  petal: { elevationDeg: 42, azimuthDeg: 0, frameM: 0.055, shiftXM: 0.026 },
  plant: { elevationDeg: 18, azimuthDeg: 30, frameM: 0.34, shiftXM: 0 },
  back: { elevationDeg: 12, azimuthDeg: 0, frameM: 0.115, shiftXM: 0, followSun: true },
  /* the poppy's three (docs/G13_HABITAT.md 7, reference/hq_ref2.jpg): the whole head
   * at the photo's own 45-degree three-quarter angle, the centre from over the top,
   * and the head with its bud. frameM is the head's own width, 5-10 cm. */
  three45: { elevationDeg: 45, azimuthDeg: 200, frameM: 0.12, shiftXM: 0 },
  centre: { elevationDeg: 72, azimuthDeg: 200, frameM: 0.05, shiftXM: 0 },
  /* low, from the head's own side, so the bud's crook reads against the background
   * instead of behind the petals (the first bud plate showed a bud hanging from nothing) */
  bud: { elevationDeg: 14, azimuthDeg: 200, frameM: 0.24, shiftXM: -0.035 },
  /* the rosette from 45 degrees above, no head in frame: dan_leaf is a LEAF photo
   * (docs/G12_REFERENCE_PASS.md round 6 job 2) */
  leaf: { elevationDeg: 35, azimuthDeg: 200, frameM: 0.3, shiftXM: 0.22, lookYM: 0.02 }
};

/** Vertical field of view of the lab camera, degrees: long, like the photos. */
export const LAB_FOV_DEG = 22;
/** Width of the studio floor the plant stands on, metres. It used to be a 30 cm
 * patch, whose edge cut a hard polygon through every plate; the floor now runs
 * past the frame of the widest view so no edge is ever visible. */
export const LAB_FLOOR_M = 12;

/** Camera position for a view of a head at (0, headY, 0). */
export function labCameraPose(view: LabView, headY: number): { pos: [number, number, number]; look: [number, number, number] } {
  const dist = view.frameM / 2 / Math.tan((LAB_FOV_DEG * Math.PI) / 360);
  const el = (view.elevationDeg * Math.PI) / 180;
  const az = (view.azimuthDeg * Math.PI) / 180;
  const look: [number, number, number] = [view.shiftXM, view.lookYM ?? headY, 0];
  return {
    look,
    pos: [
      look[0] + dist * Math.cos(el) * Math.sin(az),
      look[1] + dist * Math.sin(el),
      look[2] + dist * Math.cos(el) * Math.cos(az)
    ]
  };
}
