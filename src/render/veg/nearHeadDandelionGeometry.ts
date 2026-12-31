/* nearHeadDandelionGeometry.ts - the UNIT template for the near dandelion head
 * (docs/G12_REFERENCE_PASS.md "Dandelion"): ONE spiral of 224 narrow strap
 * florets that all root on a small receptacle and radiate long, their
 * tips chosen first on a tall flattened envelope SUNK at the pole, the strap
 * itself the quadratic Bezier that reaches the tip - PLUS the knot, the first
 * `knotStraps` slots, which leave the envelope and form dan_centre's closed bud
 * (feet on the receptacle, tips nested near the pole, arched so they curl IN),
 * plus 55 hooked stigma threads over the whole upper dome, plus the BRACTS
 * (round 5): two rings under the droop - an upright green cup and a ring curled
 * back DOWN toward the stem - built by the SAME Bezier as a strap, as a kind of
 * their own, so the plant is still ONE instanced draw. The plug that fills the
 * knot's floor and closes the waist is emitted by nearHeadDandelionBody.ts.
 * 2,530 triangles with the shipped numbers (224 x 4 x 2 + 55 x 3 x 2 +
 * 20 x 3 x 2 + 2 body bands), one instanced draw.
 * Purpose: the vertex shader (shaders/forbHeadDandelion.vert.glsl) rebuilds and
 *   jitters this shape per live forb instance, so the CPU only has to supply the
 *   parametric template, the per-vertex (kind, strap, t, side) and the seat.
 * Inputs: NEAR_HEAD_DANDELION_V1 (counts and proportions; the shader reads the
 *   SAME numbers as uniforms).
 * Outputs: `NearHeadDandelionTemplate` - an InstancedBufferGeometry (index +
 *   per-vertex aKind/aStrap/aT/aSide + the unjittered `position`) plus the live
 *   instance arrays.
 * Coordinate convention: the head's OWN frame, head-RADIUS units - the head's
 *   plane is XY (X = azimuth 0, Y = +90 deg), +Z is the head's axis (the pole),
 *   the origin is the receptacle's centre. The shader maps it with
 *   headFrame()/makeStem() (shaders/forb/headFrame.glsl), the same functions the
 *   card and the daisy mesh use, so a head cannot move at the hand-over.
 *   `position` carries the UNJITTERED unit shape: the shader never reads it, but
 *   baking it lets the unit test assert the silhouette (rim tips BELOW the base
 *   plane, pole tips back over the axis) in the numbers the shader produces.
 * Invariants: the tips are equal-area in phi (phi = acos(1 - u(1-cos phiMax))),
 *   width is a three-stop curve on u with widthPole < widthMid < widthRim, every
 *   thread's foot lies under the envelope it stands through,
 *   so the rows hold their density to the rim and the pole gets no hole; the feet
 *   sit ON the receptacle dome (`footR = receptacleR * u^footPow`, `footZ` the
 *   dome's height there), which is what stops the knot's straps standing as
 *   vertical needles with the plug showing between them; the
 *   arch's SIGN flips with u - the rim bows along towardPole (up), the pole bows
 *   against it (away from the axis) - which is what closes the knot without any
 *   fold code; every strap is its own lit surface, so no vertex is shared between
 *   straps; index type Uint16.
 *   `uPow` is applied by BOTH the builder and the shader (it was once CPU-only,
 *   which silently doubled the rim spacing in the render).
 * How to change safely: this file, the vertex shader's rebuild and
 *   nearHeadDandelionGeometry.test.ts move together - the TS function and the
 *   GLSL are the same lines. The body's surface law moves with
 *   nearHeadDandelionBody.ts and the shader's buildBody(). */
import * as THREE from 'three';
import { NEAR_HEAD_DANDELION_V1 } from '../../config/forbNearHeadDandelion';
import type { NearHeadDandelionConfig } from '../../config/forbNearHeadDandelionTypes';
import { createNearHeadInstanceBlock, type NearHeadDraw } from './nearHeadInstances';
import { emitDandelionBody } from './nearHeadDandelionBody';

const DEG = Math.PI / 180;
/** the golden angle, radians: consecutive straps land 137.5 deg apart, so the
 * rows spiral instead of lining up into ribs (phyllotaxis - the daisy's disc
 * wears the same rule). */
export const GOLDEN_ANGLE = 2.39996323;

/** what a vertex belongs to, as the aKind attribute and the shaders see it */
export const KIND_STRAP = 0;
export const KIND_THREAD = 1;
/** the head's own body under the straps: its aStrap is the AZIMUTH in radians
 * and its aT the RING with the BAND's sign (+1 the dome the feet stand on,
 * -1 the underside), not a strap index. */
export const KIND_BODY = 2;
/** a BRACT (round 5): a strap of its own kind in the SAME instanced draw, so the
 * plant stays one draw call. Its aStrap is the bract's index in its ring. */
export const KIND_BRACT = 3;

/** the slot's place along the head: 0 the pole, 1 the rim. One spiral, no zones.
 * `uPow` > 1 packs the slots toward the pole, where a strap is shortest. */
export function dandelionU(slot: number, count: number, uPow = 1): number {
  return Math.pow((slot + 0.5) / Math.max(count, 1), uPow);
}

const smoothstep = (a: number, b: number, x: number): number => {
  const k = Math.min(1, Math.max(0, (x - a) / Math.max(b - a, 1e-6)));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Where one strap (or bract) starts, where its tip lands, and how far the curve
 * bows off that chord - the three things the brief asks for, in this order. */
export interface StrapFrame {
  u: number;
  dirX: number;
  dirY: number;
  fx: number;
  fy: number;
  footZ: number;
  tipR: number;
  tipZ: number;
  bulge: number;
}

/** A BRACT (round 5, "Bracts" in the reference pass): one of two regular rings
 * under the droop, built by the SAME Bezier as a strap. The inner ring is short
 * and UPRIGHT - the green cup hidden under the droop - the outer is narrow, long
 * and curled back DOWN toward the stem: its tip is well below the head and its
 * control point bows outward, which is what arcs it down. A whorl of ten is
 * regular, not a golden-angle spiral. Mirrored by buildStrap's bract branch. */
function dandelionBractFrame(slot: number, c: NearHeadDandelionConfig): StrapFrame {
  const inner = slot < c.bractInner;
  const n = Math.max(inner ? c.bractInner : c.bracts - c.bractInner, 1);
  const i = inner ? slot : slot - c.bractInner;
  // the outer ring sits between the inner one, so the cup reads as two rows
  const yaw = ((i + (inner ? 0.5 : 0)) / n) * Math.PI * 2;
  const dirX = Math.cos(yaw);
  const dirY = Math.sin(yaw);
  return {
    u: 0,
    dirX,
    dirY,
    fx: dirX * c.bractFootR,
    fy: dirY * c.bractFootR,
    footZ: c.bractFootZ,
    tipR: inner ? c.bractInnerTipR : c.bractOuterTipR,
    tipZ: inner ? c.bractInnerTipZ : c.bractOuterTipZ,
    bulge: c.bractBulge,
  };
}

/** The three things that define one strap: where its FOOT sits, where its TIP
 * lands and how far the curve bows off that chord. Chosen in this order, which
 * is the brief's: the tip is a point on the envelope, never the side effect of an
 * angle, so the silhouette cannot drift when the width or the arch changes.
 * The vertex shader computes the same numbers and then adds the hash jitter. */
export function dandelionStrapFrame(
  slot: number,
  c: NearHeadDandelionConfig,
  thread = false,
  bract = false
): StrapFrame {
  if (bract) return dandelionBractFrame(slot, c);
  const u = dandelionU(slot, thread ? c.threads : c.straps, c.uPow);
  const yaw = slot * GOLDEN_ANGLE;
  const dirX = Math.cos(yaw);
  const dirY = Math.sin(yaw);
  /* the tip's angle from the axis: equal AREA on the cap, so no rings and no
   * pole hole. A thread is placed over the whole upper dome (item 5), linearly. */
  const phi = thread
    ? u * c.threadPhiMaxDeg * DEG
    : Math.acos(Math.min(1, Math.max(-1, 1 - u * (1 - Math.cos(c.phiMaxDeg * DEG)))));
  /* the envelope point at this phi, then item 3's knot sink: the tip z drops by
   * knotSink at the pole and eases off over knotU, so the knot sits IN the dome
   * instead of standing on it as a chimney in a hole. */
  const sink = c.knotSink * (1 - smoothstep(0, c.knotU, u));
  const envR = c.envelopeRxy * Math.sin(phi);
  const envZ = c.envelopeZ0 + c.envelopeRz * Math.cos(phi) - sink;
  /* round 3 item 2: THE KNOT. The first knotStraps slots leave the envelope law
   * and become dan_centre's closed bud: feet on the receptacle at knotFootR, tips
   * NESTED at knotTipR0 + knotTipR1 * k / knotStraps near the top of the head, and
   * arched AWAY from the axis so each one curves up and curls back IN over the
   * pole. Nothing sees through the pole any more, which is what the envelope's
   * innermost rows never managed (their tips point OUT and up). */
  const knot = !thread && slot < c.knotStraps;
  const knotTipR = c.knotTipR0 + (c.knotTipR1 * slot) / Math.max(c.knotStraps, 1);
  /* A STRAP's foot sits on the receptacle dome (dan_low), and that is what closes
   * the knot: with a flat foot plane at receptacleZ the innermost strap has to
   * climb to the envelope's pole while its tip stays near the axis, so it stands
   * as a vertical needle and the camera looks down between the needles - the dark
   * crescent in every head plate. A THREAD's foot sits on ITS OWN envelope point,
   * pulled inward and down (threadFootK, threadFootSink), so it stands through the
   * surface it belongs to instead of firing a tube out of the pole. */
  const { footR, footZ } = strapFoot(thread, knot, u, envR, envZ, c);
  /* the TIP: on the (sunk) envelope for a strap; a finger past it for a thread;
   * nested near the pole for a knot strap. */
  return {
    u,
    dirX,
    dirY,
    fx: dirX * footR,
    fy: dirY * footR,
    footZ,
    tipR: knot ? knotTipR : thread ? envR + c.threadLengthFrac * Math.sin(phi) : envR,
    tipZ: knot ? c.knotTopZ : thread ? envZ + c.threadLengthFrac * Math.cos(phi) : envZ,
    /* the SIGN flips with u: the rim arches along towardPole (up, so the tip
     * droops), the pole arches against it (away from the axis, so the tip returns
     * inward over the knot). A knot strap always arches against it: that curl IN
     * is what closes the bud. */
    bulge: knot
      ? -c.knotBulge
      : thread
        ? c.threadBulge
        : mix(-c.bulgePole, c.bulgeRim, smoothstep(0, c.knotU, u))
  };
}

/** Where a strap or thread is ROOTED (the mirror of the shader's footAndTip):
 * a knot strap on the knot's ring, a thread under its own envelope point, an
 * envelope strap on the receptacle dome. */
function strapFoot(
  thread: boolean,
  knot: boolean,
  u: number,
  envR: number,
  envZ: number,
  c: NearHeadDandelionConfig
): { footR: number; footZ: number } {
  const dome = (r: number): number =>
    c.receptacleZ + c.receptacleH * Math.sqrt(Math.max(0, 1 - (r / c.receptacleR) ** 2));
  if (knot) return { footR: c.knotFootR, footZ: dome(c.knotFootR) };
  if (thread) return { footR: envR * c.threadFootK, footZ: envZ - c.threadFootSink };
  const r = c.receptacleR * Math.pow(u, c.footPow);
  return { footR: r, footZ: dome(r) };
}

/** The strap's width at its place along the head (item 2): THREE stops on `u`,
 * read off dan_top (centre 0.06, middle 0.10, rim 0.15), times the foot's taper.
 * Shared by the builder, the unit test and the shader's uWidth. */
export function dandelionWidthU(u: number, c: NearHeadDandelionConfig): number {
  const half = 0.5;
  const inner = mix(c.widthPole, c.widthMid, smoothstep(0, half, u));
  const outer = mix(c.widthMid, c.widthRim, smoothstep(half, 1, u));
  return mix(inner, outer, smoothstep(half, 1, u));
}

/** One point of one strap (or thread), in the head's frame, head-radius units:
 * `t` along (0 foot, 1 tip), `side` across (-1..1): the quadratic Bezier from
 * the frame, given its width and its face normal. The shader rebuilds this per
 * instance; this function is the MEAN shape, and the unit test asserts it. */
export function dandelionStrapPoint(
  slot: number,
  t: number,
  side: number,
  c: NearHeadDandelionConfig,
  thread = false,
  bract = false
): { p: [number, number, number]; n: [number, number, number]; u: number } {
  const fr = dandelionStrapFrame(slot, c, thread, bract);
  const { u, dirX, dirY } = fr;
  const tipX = dirX * fr.tipR;
  const tipY = dirY * fr.tipR;
  const chordX = tipX - fr.fx;
  const chordY = tipY - fr.fy;
  const chordZ = fr.tipZ - fr.footZ;
  /* the chord's normal in the meridian plane: a horizontal chord gets UP, a
   * vertical one gets the direction toward the axis. */
  const px = -chordZ * dirX;
  const py = -chordZ * dirY;
  const pz = Math.hypot(chordX, chordY);
  const pl = Math.hypot(px, py, pz) || 1;
  const bow = Math.hypot(chordX, chordY, chordZ) * fr.bulge;
  /* round 3 item 7: a thread's control point also leaves the meridian plane along
   * the TANGENT (-dirY, dirX), which is the hook - a rod becomes a curved,
   * club-ended stigma thread, the fringe at the top of dan_head. */
  const hook = thread ? Math.hypot(chordX, chordY, chordZ) * c.threadHook : 0;
  const cx = fr.fx + chordX * 0.5 + (px / pl) * bow - dirY * hook;
  const cy = fr.fy + chordY * 0.5 + (py / pl) * bow + dirX * hook;
  const cz = fr.footZ + chordZ * 0.5 + (pz / pl) * bow;
  // the quadratic Bezier through foot -> ctrl -> tip
  const mt = 1 - t;
  const bx = mt * mt * fr.fx + 2 * mt * t * cx + t * t * tipX;
  const by = mt * mt * fr.fy + 2 * mt * t * cy + t * t * tipY;
  const bz = mt * mt * fr.footZ + 2 * mt * t * cz + t * t * fr.tipZ;
  const tgX = mix(cx - fr.fx, tipX - cx, t);
  const tgY = mix(cy - fr.fy, tipY - cy, t);
  const tgZ = mix(cz - fr.footZ, fr.tipZ - cz, t);
  const tl = Math.hypot(tgX, tgY, tgZ) || 1;
  const vX = tgX / tl;
  const vY = tgY / tl;
  const vZ = tgZ / tl;
  /* width: the knot's straps are one width (a bud); a thread swells to its club;
   * an envelope strap follows the three-stop curve. ALL of them narrow over their
   * last stretch (round 3 item 3: dan_rimtip tapers near the end instead of
   * stopping like a paddle). */
  const spine = bract
    ? slot < c.bractInner
      ? c.bractInnerWidth
      : c.bractOuterWidth
    : slot < c.knotStraps && !thread
      ? c.knotWidth
      : thread
        ? c.threadWidthFrac * mix(1, c.threadWidthEndK, t)
        : dandelionWidthU(u, c) * (c.rootK + (1 - c.rootK) * smoothstep(0, 0.7, t));
  const width = spine * (1 - c.tipTaper * smoothstep(0.82, 1, t));
  const ax = -dirY;
  const ay = dirX;
  const off = side * width * 0.5;
  /* the face normal cross(across, along), then the free gutter: lean it outward
   * across the strap so the sides shade round on two columns of vertices. */
  let nx = ay * vZ;
  let ny = -ax * vZ;
  const nz = ax * vY - ay * vX;
  nx += ax * side * c.gutter;
  ny += ay * side * c.gutter;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return { p: [bx + ax * off, by + ay * off, bz], n: [nx / nl, ny / nl, nz / nl], u };
}

/** Vertex and triangle counts for a config: asserted by the builder's own test
 * and quoted in the tris gate. */
export function nearHeadDandelionCounts(c: NearHeadDandelionConfig): {
  vertices: number;
  tris: number;
} {
  const capBands = 2;
  return {
    vertices:
      c.straps * (c.floretSegments + 1) * 2 +
      c.threads * (c.threadSegments + 1) * 2 +
      c.bracts * (c.bractSegments + 1) * 2 +
      capBands * (c.bodyRings + 1) * c.bodySides,
    tris:
      c.straps * c.floretSegments * 2 +
      c.threads * c.threadSegments * 2 +
      c.bracts * c.bractSegments * 2 +
      capBands * c.bodyRings * c.bodySides * 2
  };
}

export type NearHeadDandelionTemplate = NearHeadDraw;


/** Build the template: two columns of vertices along every strap, quads between
 * consecutive stations, no shared vertices between straps (a strap is its own
 * lit surface, so its normals must not average with its neighbour's). */
export function createNearHeadDandelionTemplate(
  c: NearHeadDandelionConfig = NEAR_HEAD_DANDELION_V1
): NearHeadDandelionTemplate {
  const bgeo = new THREE.InstancedBufferGeometry();
  const { vertices, tris } = nearHeadDandelionCounts(c);
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const aKind = new Float32Array(vertices);
  const aStrap = new Float32Array(vertices);
  const aT = new Float32Array(vertices);
  const aSide = new Float32Array(vertices);
  const index = new Uint16Array(tris * 3);

  let v = 0;
  let ix = 0;
  /** one strap (or thread): S+1 stations of two vertices */
  const build = (slot: number, segments: number, kind: number) => {
    const first = v;
    for (let seg = 0; seg <= segments; seg++) {
      const t = seg / segments;
      for (const side of [-1, 1]) {
        const { p, n } = dandelionStrapPoint(
          slot,
          t,
          side,
          c,
          kind === KIND_THREAD,
          kind === KIND_BRACT
        );
        position[v * 3] = p[0];
        position[v * 3 + 1] = p[1];
        position[v * 3 + 2] = p[2];
        normal[v * 3] = n[0];
        normal[v * 3 + 1] = n[1];
        normal[v * 3 + 2] = n[2];
        aKind[v] = kind;
        aStrap[v] = slot;
        aT[v] = t;
        aSide[v] = side;
        v++;
      }
    }
    for (let seg = 0; seg < segments; seg++) {
      const a = first + seg * 2;
      index[ix++] = a;
      index[ix++] = a + 1;
      index[ix++] = a + 2;
      index[ix++] = a + 1;
      index[ix++] = a + 3;
      index[ix++] = a + 2;
    }
  };
  for (let slot = 0; slot < c.straps; slot++) build(slot, c.floretSegments, KIND_STRAP);
  for (let i = 0; i < c.threads; i++) build(i, c.threadSegments, KIND_THREAD);
  /* the bracts (round 5): two rings under the droop, the same Bezier, a kind of
   * their own, so the whole plant is still ONE instanced draw. */
  for (let i = 0; i < c.bracts; i++) build(i, c.bractSegments, KIND_BRACT);
  /* the body the straps shingle over, so a gap reads as shadow */
  ({ v, ix } = emitDandelionBody(c, { position, normal, aKind, aStrap, aT, aSide, index }, v, ix, KIND_BODY));

  bgeo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  bgeo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  bgeo.setAttribute('aKind', new THREE.BufferAttribute(aKind, 1));
  bgeo.setAttribute('aStrap', new THREE.BufferAttribute(aStrap, 1));
  bgeo.setAttribute('aT', new THREE.BufferAttribute(aT, 1));
  bgeo.setAttribute('aSide', new THREE.BufferAttribute(aSide, 1));
  bgeo.setIndex(new THREE.BufferAttribute(index, 1));
  return createNearHeadInstanceBlock(bgeo, c.maxInstances);
}
