/* treeLabViews.ts - the fixed cameras of the tree lab (treelab.html).
 * Purpose: every view is measured from the tree and the sun, never from world
 *   coordinates, so a shot cannot miss and nobody hunts for an angle. Each view names
 *   the reference photo it is framed after (~/voxel_3js/strand_refs/oak_1115, local).
 * Inputs: the tree's height H, a leaf point (the lowest twig-end leaf, see main.ts) and
 *   the sun's azimuth. Outputs: camera position, look-at point, vertical fov.
 * Units: metres, degrees. `sunRelDeg` puts the camera round the tree FROM the sun's
 *   side: 0 = the sun behind the camera (front-lit), 90 = side-lit, 180 = the camera
 *   looks into the sun (back-lit).
 * How to change safely: add or edit a row; tools/oak_lab_shots.sh shoots every row. */
export interface TreeLabView {
  /** what the view is for, and the reference photo it matches */
  readonly note: string;
  /** hour of day (game clock) the view is lit at */
  readonly hours: number;
  readonly sunRelDeg: number;
  /** 0 = level, + = camera above the look point */
  readonly elevationDeg: number;
  readonly fovDeg: number;
  /** what the camera looks at: the tree (`yFrac` of H on the trunk axis), the trunk
   * surface at `yM`, or the leaf point */
  readonly look: { tree: number } | { trunkM: number } | 'leaf';
  /** metres from the look point; `frameM` instead fits that many metres in height */
  readonly backM?: number;
  /** height of the frame in units of H (whole-tree views) */
  readonly frameH?: number;
  /** camera height above ground in metres, overriding elevation (the ground-up view) */
  readonly camYM?: number;
}

export const TREE_LAB_VIEWS: Readonly<Record<string, TreeLabView>> = {
  full: { note: 'whole tree, side-front sun (ref1)', hours: 10.5, sunRelDeg: 50, elevationDeg: 4,
    fovDeg: 35, look: { tree: 0.45 }, frameH: 1.25 },
  field: { note: 'lone field tree, low side sun (ref9)', hours: 17.2, sunRelDeg: 100, elevationDeg: 2,
    fovDeg: 35, look: { tree: 0.4 }, frameH: 1.15 },
  trunkUp: { note: 'from the base looking up into the crown, sun behind the crown (ref8)',
    hours: 10.5, sunRelDeg: 150, elevationDeg: 0, fovDeg: 75, look: { tree: 0.55 }, backM: 3.2, camYM: 1.2 },
  trunk2m: { note: 'SC2e gate crop: 2 m of trunk at chest height, same light as bark (the flare band)',
    hours: 16.5, sunRelDeg: 75, elevationDeg: 0, fovDeg: 40, look: { trunkM: 1.6 }, backM: 1.65 },
  bark: { note: '1 m of trunk at chest height, side light (ref4)', hours: 16.5, sunRelDeg: 75,
    // SC2c-fix: 1.3 m off the surface framed a 1.68 m-wide window, so a 0.88 m trunk filled barely
    // half of it and the plate read as sky and grass. 0.62 m puts ~0.80 m of bark edge to edge, inside the 0.84 m trunk.
    elevationDeg: 0, fovDeg: 40, look: { trunkM: 1.4 }, backM: 0.62 },
  leaf: { note: 'a twig-end leaf cluster at 40 cm, sun behind it (ref6/ref7)', hours: 10.5,
    sunRelDeg: 170, elevationDeg: -15, fovDeg: 40, look: 'leaf', backM: 0.45 },
  crown: { note: 'mid distance 15 m, crown clumps and holes against sky (ref1/ref2)', hours: 10.5,
    sunRelDeg: 60, elevationDeg: 10, fovDeg: 35, look: { tree: 0.65 }, backM: 15 },
  sapling: { note: 'OAK3-1c: the year-1 self-organizing stem (?sc=lines&gen=sotm), framed mid-height',
    hours: 10.5, sunRelDeg: 60, elevationDeg: 6, fovDeg: 35, look: 'leaf', backM: 2.2 },
  fork: { note: 'OAK3-5a: the bole top and first fork close - the hole plate (user 17:00). Must show bark: '
    + 'the chain continues into the thickest successor (rule A.1), no pale ring, no flat lid.',
    hours: 10.5, sunRelDeg: 50, elevationDeg: 12, fovDeg: 40, look: { tree: 0.45 }, backM: 2.6 },
  // OAK3-LOD L1: fixed distances across the pixel-rule bands, for the no-pop path shots.
  far30: { note: 'LOD0/1 edge (~9 m lobe band passed)', hours: 10.5, sunRelDeg: 60,
    elevationDeg: 2, fovDeg: 35, look: { tree: 0.5 }, backM: 30 },
  far90: { note: 'LOD1/2 edge (~93 m blade band)', hours: 10.5, sunRelDeg: 60,
    elevationDeg: 2, fovDeg: 35, look: { tree: 0.5 }, backM: 90 },
  far200: { note: 'between blade and shoot-cluster bands', hours: 10.5, sunRelDeg: 60,
    elevationDeg: 2, fovDeg: 35, look: { tree: 0.5 }, backM: 200 },
  far500: { note: 'LOD2/3 edge (~373 m cluster band)', hours: 10.5, sunRelDeg: 60,
    elevationDeg: 2, fovDeg: 35, look: { tree: 0.5 }, backM: 500 },
  far1000: { note: 'very far: clump shells', hours: 10.5, sunRelDeg: 60,
    elevationDeg: 2, fovDeg: 35, look: { tree: 0.5 }, backM: 1000 }
};

/** N11b: fit BOTH tree extents (height and crown width) with a 10 % margin, so a 25 m oak
 *  is never cropped at the top. The old code fitted height only. */
export function fitFrameDistance(frameHeightM: number, frameWidthM: number, fovDeg: number, aspect: number): number {
  const t = Math.tan((fovDeg * Math.PI) / 360);
  return 1.1 * Math.max(frameHeightM / 2 / t, frameWidthM / 2 / (t * Math.max(0.5, aspect)));
}

export interface TreeLabPose {
  pos: [number, number, number];
  look: [number, number, number];
  fovDeg: number;
}

/** Camera pose for `view`, for a tree of height `heightM` rooted at the origin whose
 * trunk radius at chest height is `trunkRM`, with the lowest leaf at `leaf` and the
 * sun at azimuth `sunAzDeg` (atan2(z, x) of the direction TO the sun). */
export function treeLabPose(
  view: TreeLabView, heightM: number, trunkRM: number,
  leaf: [number, number, number], sunAzDeg: number, centre?: [number, number],
  crownWidthM = heightM * 0.8, aspect = 16 / 9
): TreeLabPose {
  const [cx, cz] = centre ?? [0, 0]; // SC2b-fix: the trunk is not at x=z=0 once it leans
  const az = ((sunAzDeg + view.sunRelDeg) * Math.PI) / 180;
  const dirX = Math.cos(az);
  const dirZ = Math.sin(az);
  let look: [number, number, number];
  let dist: number;
  if (view.look === 'leaf') {
    look = leaf;
    dist = view.backM ?? 0.5;
  } else if ('trunkM' in view.look) {
    // the bark SURFACE facing the camera, not the trunk axis
    look = [cx + dirX * trunkRM, view.look.trunkM, cz + dirZ * trunkRM];
    dist = view.backM ?? 1.3;
  } else {
    look = [cx, view.look.tree * heightM, cz];
    dist = view.frameH
      ? fitFrameDistance(view.frameH * heightM, Math.max(crownWidthM, heightM * 0.4), view.fovDeg, aspect)
      : (view.backM ?? 10);
  }
  const el = (view.elevationDeg * Math.PI) / 180;
  const horiz = dist * Math.cos(el);
  const y = view.camYM ?? look[1] + dist * Math.sin(el);
  return {
    pos: [look[0] + dirX * horiz, y, look[2] + dirZ * horiz],
    look,
    fovDeg: view.fovDeg
  };
}
