/* nearHeadDandelionBody.ts - the near dandelion head's own BODY: the small
 * receptacle the strap florets' feet stand on, and the plug that closes the knot
 * so a gap between two straps reads as the deep-orange shadow the photos show and
 * never as the sky behind the head (docs/G12_REFERENCE_PASS.md).
 * Purpose: one emitter that fills the next free span of the head template's
 *   buffers; nearHeadDandelionGeometry.ts owns the straps and the threads.
 * Inputs: the same NEAR_HEAD_DANDELION_V1 numbers the shader reads as uniforms
 *   (uBody, uBodyBase in shaders/forbHeadDandelion.vert.glsl, which maps the
 *   parametric (aStrap = azimuth, aT = ring-with-band-sign) the same way).
 * Outputs: the offsets just past what it wrote.
 * Coordinate convention: the head's OWN frame, head-RADIUS units - XY is the
 *   head's plane, +Z its axis (the pole), the origin the receptacle's centre.
 * Invariants: the dome starts AT the pole (q = 0), so no plate can show sky
 *   through it; the plug stays INSIDE receptacleR, because the straps roof
 *   nothing - whatever sits at the centre IS the visible centre, so a big body
 *   reads as a dark blob (asserted in nearHeadDandelionGeometry.test.ts); the
 *   underside band starts at -BODY_UNDER_T so the two bands meet with a hairline
 *   seam, not a shared ring.
 * How to change safely: these six lines of surface law are mirrored by buildBody()
 *   in forbHeadDandelion.vert.glsl - change one, change the other. */
import type { NearHeadDandelionConfig } from '../../config/forbNearHeadDandelionTypes';

/** the body's underside starts this far DOWN from the equator: aT = 0 would read
 * as the dome's own band, so the two meet with a 0.3 mm seam, not a shared ring. */
export const BODY_UNDER_T = 0.02;

/** The template's vertex/index buffers, passed to an emitter that fills the next
 * free span of each. */
export interface HeadBuffers {
  position: Float32Array;
  normal: Float32Array;
  aKind: Float32Array;
  aStrap: Float32Array;
  aT: Float32Array;
  aSide: Float32Array;
  index: Uint16Array;
}

/** Lay out the head's BODY: the small receptacle the florets' feet stand on, the
 * thing that closes the gaps between them so a gap reads as the deep-orange
 * shadow the photos show and never as the sky. Two bands, wound the same way:
 *  - the DOME (aT > 0): the top of an ellipsoid, starting AT the pole (q = 0, so
 *    the pole is closed - the 19:54 plates showed sky through it) out to the
 *    equator. It is a PLUG under the knot: smaller than receptacleR, because the
 *    straps roof nothing and a bigger body would show as a dark field.
 *  - the UNDERSIDE (aT < 0): round 4 item 2 turned it from a cone that narrowed to
 *    the stem into a CUP that FLARES out as it goes down (a negative
 *    `bodyTaperFrac`), with its lip at z about 0 under the droop. The `dome` plate
 *    was seeing the background straight through the waist; nothing behind the head
 *    may be visible through the strap layer. aT carries -(0.02..1) down the cup.
 * Returns the offsets just past what it wrote. */
export function emitDandelionBody(
  c: NearHeadDandelionConfig,
  buf: HeadBuffers,
  v0: number,
  ix0: number,
  kindBody: number
): { v: number; ix: number } {
  let v = v0;
  let ix = ix0;
  for (const band of [1, -1]) {
    ({ v, ix } = emitBodyBand(c, buf, v, ix, band, kindBody));
  }
  return { v, ix };
}

/** One band of the body: `band` +1 the dome the feet stand on, -1 the underside.
 * aStrap carries the azimuth; aSide stays 0 - the round-5 mosaic that wanted an
 * angle here was deleted (round 6 correction), and every strap use of aSide is
 * gated by isStrap. */
function emitBodyBand(
  c: NearHeadDandelionConfig,
  buf: HeadBuffers,
  v0: number,
  ix0: number,
  band: number,
  kindBody: number
): { v: number; ix: number } {
  const { position, normal, aKind, aStrap, aT, aSide, index } = buf;
  // a cone's outward normal is constant: (depth, -taper*radius) in the meridian
  const coneN = Math.hypot(c.bodyDepthFrac, c.bodyTaperFrac * c.bodyRadiusFrac) || 1;
  const first = v0;
  const inner = band > 0 ? 0 : BODY_UNDER_T;
  let v = v0;
  let ix = ix0;
  for (let r = 0; r <= c.bodyRings; r++) {
    const q = inner + (1 - inner) * (r / c.bodyRings);
    for (let s = 0; s < c.bodySides; s++) {
      const yaw = (s / c.bodySides) * Math.PI * 2;
      const cx = Math.cos(yaw);
      const cy = Math.sin(yaw);
      const [px, py, pz, nx, ny, nz] = bodySurface(c, band, q, cx, cy, coneN);
      position[v * 3] = px;
      position[v * 3 + 1] = py;
      position[v * 3 + 2] = pz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      normal[v * 3] = nx / nl;
      normal[v * 3 + 1] = ny / nl;
      normal[v * 3 + 2] = nz / nl;
      aKind[v] = kindBody;
      aStrap[v] = yaw;
      aT[v] = band * q;
      /* aSide stays 0 on a body vertex: the round-5 mosaic that needed an angle was
       * deleted by the round-6 correction, and nothing here reads it anyway. */
      aSide[v] = 0;
      v++;
    }
  }
  for (let r = 0; r < c.bodyRings; r++) {
    for (let s = 0; s < c.bodySides; s++) {
      const ring = first + r * c.bodySides;
      const a = ring + s;
      // the last column wraps to the first: same yaw, so the seam is coincident
      const b = ring + ((s + 1) % c.bodySides);
      const up = a + c.bodySides;
      const upB = b + c.bodySides;
      // Both bands' rings run DOWNWARD as r grows - the dome toward its
      // equator, the underside toward the stem - so ONE winding puts every face
      // normal OUT, the sign the straps' own triangles carry (the geometry test
      // pins that consistency).
      index[ix++] = a;
      index[ix++] = up;
      index[ix++] = b;
      index[ix++] = b;
      index[ix++] = up;
      index[ix++] = upB;
    }
  }
  return { v, ix };
}

/** One point of the body's surface: `band` +1 the ellipsoid's dome (q 0 the pole,
 * 1 the equator), -1 the conical underside below it. Returns position and the
 * UNNORMALISED outward normal - the dome's is an ellipsoid's (x/a^2, z/b^2), the
 * cone's is constant (depth, -taper*radius) in the meridian. The vertex shader
 * (forbHeadDandelion.vert.glsl, buildBody) mirrors these six lines. */
function bodySurface(
  c: NearHeadDandelionConfig,
  band: number,
  q: number,
  cx: number,
  cy: number,
  coneN: number
): [number, number, number, number, number, number] {
  if (band > 0) {
    const h = Math.sqrt(Math.max(0, 1 - q * q));
    return [
      cx * c.bodyRadiusFrac * q,
      cy * c.bodyRadiusFrac * q,
      c.bodyBaseFrac + c.bodyLiftFrac * h,
      (q / c.bodyRadiusFrac) * cx,
      (q / c.bodyRadiusFrac) * cy,
      h / c.bodyLiftFrac
    ];
  }
  return [
    cx * (c.bodyRadiusFrac * (1 - c.bodyTaperFrac * q)),
    cy * (c.bodyRadiusFrac * (1 - c.bodyTaperFrac * q)),
    c.bodyBaseFrac - c.bodyDepthFrac * q,
    (c.bodyDepthFrac / coneN) * cx,
    (c.bodyDepthFrac / coneN) * cy,
    -(c.bodyTaperFrac * c.bodyRadiusFrac) / coneN
  ];
}
