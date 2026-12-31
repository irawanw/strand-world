/* forestHandoff.ts - X8 §10.3/I3: the ONE distance rule that owns the mesh<->impostor swap.
 * Purpose: both tiers derive their keep from the same pure function of horizontal distance, so
 * a tree has no hard cut and no frame where both tiers (or neither) draw it.
 * Inputs: dh (metres, camera to bole), scale (the stand variation scale), and the handoff config.
 * Outputs: mesh keep km = 1 - impostor keep ki. The record radius R is the half diagonal of the
 *  baked bounds (17.85 m for our oak); SI marches from OUTSIDE its sphere, so the swap must be
 *  1.5 R away, not the old 12 m that put the camera inside the sphere (the 'giant bark plate').
 * Invariants: pure, deterministic, no three.js. The screen-door is bayer4(px) in [0,1):
 *   mesh draws when bayer < km, impostor draws when bayer >= km  (exact XOR).
 * How to change safely: edit FOREST_WALK_LAB.quality, not this file; forestHandoff.test.ts pins
 * the complement for t = 0/.25/.5/.75/1 over the full 4x4 tile. */
export interface HandoffCfg {
  /** record radius in metres (half the bake bbox diagonal) */
  recordRadiusM: number;
  /** multiples of R*scale at which the dissolve starts (ring mode) */
  handoffR: number;
  /** dissolve width in metres (1.5 s at walking speed) */
  handoffBandM: number;
  /** the bake's record centre in object space; the camera leaves the SPHERE, not a ring */
  centreXM: number; centreYM: number; centreZM: number;
  marginM: number;
  mode: 'sphere' | 'ring';
}

/** The record centre from the bake bounds (forest_oak_bounds.json), object space. */
export const OAK_RECORD_CENTRE = [-3.37, 12.6, 2.79] as const;

export function handoffStartM(scale: number, cfg: HandoffCfg): number {
  return cfg.handoffR * cfg.recordRadiusM * scale;
}

/** Impostor coverage: 0 near the tree, 1 far from it. No temporal state: the band is a
 *  spatial ramp, so walking back through it reverses the same pixels (no hysteresis pop). */
export function impostorKeep(dh: number, scale: number, cfg: HandoffCfg): number {
  const d0 = handoffStartM(scale, cfg);
  return Math.max(0, Math.min(1, (dh - d0) / Math.max(1e-3, cfg.handoffBandM)));
}

export function meshKeep(dh: number, scale: number, cfg: HandoffCfg): number {
  return 1 - impostorKeep(dh, scale, cfg);
}

/** Distance from the camera to the record SPHERE surface, in metres; < 0 = inside.
 *  `d` is camera minus the TRANSFORMED record centre, so the object-space offset
 *  (x/z as well as y) is already included. */
export function sphereGapWorld(dx: number, dy: number, dz: number, scale: number, cfg: HandoffCfg): number {
  return Math.hypot(dx, dy, dz) - cfg.recordRadiusM * scale;
}

/** Bole-seat form, for callers that only cached x/z/seat (the y offset is applied here). */
export function sphereGapM(dx: number, dy: number, dz: number, scale: number, cfg: HandoffCfg): number {
  return sphereGapWorld(dx, dy - cfg.centreYM * scale, dz, scale, cfg);
}

export function impostorKeep3(gap: number, cfg: HandoffCfg): number {
  return Math.max(0, Math.min(1, (gap - cfg.marginM) / Math.max(1e-3, cfg.handoffBandM)));
}

export function meshKeep3(gap: number, cfg: HandoffCfg): number {
  return 1 - impostorKeep3(gap, cfg);
}

/** The same 4x4 ordered dither as shaders/lib/dither.glsl:20 (and its WGSL twin in
 *  forestRaster.wgsl). (k + 0.5)/16, never exactly 0 or 1. */
export function bayer4(px: readonly [number, number]): number {
  const ix = ((Math.floor(px[0]) % 4) + 4) % 4, iy = ((Math.floor(px[1]) % 4) + 4) % 4;
  const loX = ix % 2, loY = iy % 2, hiX = Math.floor(ix / 2), hiY = Math.floor(iy / 2);
  const a = (2 * loX + 3 * loY) % 4, b = (2 * hiX + 3 * hiY) % 4;
  return (4 * a + b + 0.5) / 16;
}
