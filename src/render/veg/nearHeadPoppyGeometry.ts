/* nearHeadPoppyGeometry.ts - the CPU template for the near POPPY head
 * (docs/G13_HABITAT.md 7 "A1 poppy"): four broad obovate petals in a shallow bowl, a
 * ring of dark stamens, an urn ovary with a flat stigma crown, and one pale hairy bud.
 * Purpose: bake the whole head ONCE from config/forbNearHeadPoppy.ts, in head-radius
 *   units, in the head's own frame (plane XY, +Z the head's axis) - the same frame the
 *   far card and the other near heads use, so the hand-over cannot move the flower.
 * Inputs: NEAR_HEAD_POPPY_V1.
 * Outputs: one InstancedBufferGeometry + the six forb instance attributes, and the
 *   counts the unit test asserts (petals, stamens, triangles).
 * Invariants:
 *   - the builder bakes the SURFACE (petal outline, bowl, veins, wavy margin) and the
 *     vertex shader only turns it per plant - the yarrow's "the builder and the shader
 *     run the same lines" rule, so the test's silhouette is the render's silhouette;
 *   - SEVEN per-vertex attributes, the yarrow's exact set (position, aStrap, aCard,
 *     aCentre, aNormal, aMisc, aRK). The yarrow hit ANGLE's attribute ceiling when an
 *     eighth was added and the program failed to LINK; a poppy number that needs a new
 *     slot rides inside aRK (rim, axis distance, height, kind) or aMisc
 *     (size, rotation, part index, shade);
 *   - kind rides in aRK.w: 0 petal, 1 stamen, 2 ovary, 3 stigma crown, 4 bud;
 *   - no RNG: the layout is even, and every "random" number the render wants is
 *     hash12(plantKey, aStrap) in the vertex shader, so nothing re-rolls per frame.
 * How to change safely: every number is in config/forbNearHeadPoppy.ts + TUNING.md;
 *   the outline lives in petalWidth()/petalSurface(), which the test calls directly. */
import * as THREE from 'three';
import { NEAR_HEAD_POPPY_V1, type NearHeadPoppyConfig } from '../../config/forbNearHeadPoppy';
import { createNearHeadInstanceBlock, type NearHeadDraw } from './nearHeadInstances';
import { HORIZON_RULE_V1, hzOn } from '../../lod/horizonRule';

/** the vertex kinds, packed into aRK.w (see the header) */
export const POPPY_PETAL = 0;
export const POPPY_STAMEN = 1;
export const POPPY_OVARY = 2;
export const POPPY_CROWN = 3;
export const POPPY_BUD = 4;
export const POPPY_CROOK = 5;

export interface NearHeadPoppyTemplate extends NearHeadDraw {
  petals: number;
  stamens: number;
  triangles: number;
}

/** the arrays one bake pass writes into, plus the running vertex cursor */
interface PoppyBake {
  pos: Float32Array;
  card: Float32Array;
  radial: Float32Array;
  nrm: Float32Array;
  centre: Float32Array;
  strap: Float32Array;
  misc: Float32Array;
  idx: number[];
  v: number;
}

type Vec3 = [number, number, number];

/** the petal's angular half-width at t (0 base, 1 rim), radians: the claw holds
 * `baseArcFrac` of it, the petal flares to `petalArcRad` by `peakT` (the widest point
 * ABOVE the middle, the brief's obovate), and `tipRound` takes the rim back in. */
export function petalArc(c: NearHeadPoppyConfig, t: number): number {
  const flare = c.baseArcFrac + (1 - c.baseArcFrac) * smooth(0, c.peakT, t);
  const tip = 1 - c.tipRound * Math.pow(smooth(c.peakT, 1, t), 1.6);
  return c.petalArcRad * flare * tip;
}

const smooth = (a: number, b: number, x: number): number => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** the petal's surface height along its own normal: the bowl it shares with the other
 * three, the fine radial veins, and the tip curling back over the bowl. */
export function petalSurface(c: NearHeadPoppyConfig, u: number, t: number): number {
  const bowl = c.bowlDepth * (0.5 * t * t + 0.5 * u * u * t);
  const veins = c.veinAmp * Math.sin(u * c.veinCount * Math.PI);
  const flap = c.edgeFlap * smooth(0.7, 1, t) * (1 - 0.3 * u * u);
  return bowl + veins + flap;
}

/** the petal's OUTLINE in its own plane, before the bowl lifts it and before it is
 * leaned out of the head axis: x across (half-widths), z along the petal, both in
 * units of the petal's own length. The rim curves back at |x| = 1 by `cornerPull`,
 * which is what turns a chord into an arc. Exported so the test can read the outline
 * without baking a mesh. */
export function petalPlan(c: NearHeadPoppyConfig, u: number, v: number): [number, number] {
  const uu = u * 2 - 1;
  /* the rim scallops: the margin waves INWARD (never past the head's radius) and only
   * over the outer part, where the photo's margin is crinkled */
  const rho = v * (1 - c.waveFrac * (1 - Math.cos(uu * c.waveFreq)) * smooth(0.6, 1, v));
  const phi = petalArc(c, v) * uu;
  return [Math.sin(phi) * rho, Math.cos(phi) * rho];
}

/** lean a petal out of the head axis by `tilt` (0 = straight up the axis) */
const leanX = (p: Vec3, tilt: number): Vec3 => {
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  return [p[0], p[1] * ct - p[2] * st, p[1] * st + p[2] * ct];
};

/** push one vertex; `centre` is the part's own midpoint (the jitter pivot) */
function pushVert(
  b: PoppyBake,
  p: Vec3,
  n: Vec3,
  card: [number, number],
  centre: Vec3,
  misc: [number, number, number, number],
  rim: number,
  kind: number,
  strap: number
): void {
  const v = b.v++;
  b.pos.set(p, v * 3);
  b.nrm.set(n, v * 3);
  b.centre.set(centre, v * 3);
  b.misc.set(misc, v * 4);
  b.card.set(card, v * 2);
  b.strap[v] = strap;
  b.radial.set([rim, Math.hypot(p[0], p[1]), p[2], kind], v * 4);
}

/** bake a parametric surface as a (cols+1) x (rows+1) grid; the normal comes from the
 * surface's own finite differences, so every part is lit honestly. */
function bakeGrid(
  b: PoppyBake,
  cols: number,
  rows: number,
  pos: (u: number, v: number) => Vec3,
  centre: Vec3,
  size: number,
  rot: number,
  index: number,
  shade: number,
  kind: number,
  strap: number,
  ring = false
): number {
  const e = 1e-4;
  const base = b.v;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const v = j / rows;
      const p = pos(u, v);
      const du = sub(pos(Math.min(1, u + e), v), pos(Math.max(0, u - e), v));
      const dv = sub(pos(u, Math.min(1, v + e)), pos(u, Math.max(0, v - e)));
      const n = norm(cross(du, dv));
      /* a ring part (the stigma crown) carries its own angle instead of a flat u, so
       * the fragment shader can paint 8-12 rays radiating from the middle */
      const card: [number, number] = ring
        ? [Math.cos(u * Math.PI * 2) * v, Math.sin(u * Math.PI * 2) * v]
        : [u * 2 - 1, v];
      pushVert(b, p, n, card, centre, [size, rot, index, shade], v, kind, strap);
    }
  }
  let tris = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = base + j * (cols + 1) + i;
      const c0 = a + 1;
      const d = a + cols + 2;
      b.idx.push(a, a + cols + 1, c0, c0, a + cols + 1, d);
      tris += 2;
    }
  }
  return tris;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0]
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** one petal: the outline and the bowl from the two exported functions, then leaned
 * out of the axis by `tilt` and turned to its azimuth. */
function bakePetal(c: NearHeadPoppyConfig, i: number, tilt: number, az: number, b: PoppyBake): number {
  const len = c.petalLen * (i % 2 === 0 ? 1 : c.scaleIn);
  const pos = (u: number, v: number): Vec3 => {
    const [px, pz] = petalPlan(c, u, v);
    const h = petalSurface(c, u * 2 - 1, v) * len;
    return leanX([px * len, h, 0.02 * c.petalLen + pz * len], tilt);
  };
  const mid = pos(0.5, 0.55);
  return bakeGrid(b, c.segsAcross, c.segsUp, pos, mid, len, az, i, i % 2 === 0 ? 1 : 0.86, POPPY_PETAL, i);
}

/** the stamen ring: one thin ribbon per filament rising off the ovary and curling in,
 * with the anther's own two triangles at its top. */
function bakeStamens(c: NearHeadPoppyConfig, b: PoppyBake): number {
  let tris = 0;
  for (let i = 0; i < c.stamenCount; i++) {
    const az = (i / c.stamenCount) * Math.PI * 2;
    const h = c.stamenH;
    const pos = (u: number, v: number): Vec3 => {
      const r = c.stamenBaseR + (c.stamenTopR - c.stamenBaseR) * v - c.stamenCurl * v * v * v;
      const side = (u - 0.5) * 2 * c.stamenWidth;
      return [r + side, 0, h * v];
    };
    tris += bakeGrid(b, 1, c.stamenSegs, pos, pos(0.5, 1), h, az, i, 1, POPPY_STAMEN, i);
    /* the anther: a small card at the filament's tip, turned to face out */
    const aPos = (u: number, v: number): Vec3 => {
      const s = c.antherDiam * 0.5;
      return [c.stamenTopR - c.stamenCurl + (v - 0.5) * s * 2, (u - 0.5) * s * 2, h + (u - 0.5) * s];
    };
    tris += bakeGrid(b, 1, 1, aPos, pos(0.5, 1), c.antherDiam, az, i, 1, POPPY_STAMEN, i + 0.5);
  }
  return tris;
}

/** the urn: a lathe of four profile rings, then the flat crown disc the stigma rays
 * are painted on (the fragment shader reads aCard's angle for the rays). */
function bakeOvary(c: NearHeadPoppyConfig, b: PoppyBake): number {
  const prof: [number, number][] = [
    [0.0, c.ovaryWaist * 0.75],
    [0.4, c.ovaryR],
    [0.78, c.ovaryWaist],
    [0.88, c.crownR],
    /* and the urn CLOSES toward the axis under the stigma disc. Left open it showed as
     * a black hole in the middle of the head: the crown disc alone did not cover the
     * mouth from a top-down view, and the eye looks straight through the urn. */
    [1.0, c.crownR * 0.12]
  ];
  const lathe = (u: number, v: number): Vec3 => {
    const k = Math.min(prof.length - 1, Math.floor(v * (prof.length - 1)));
    const f = v * (prof.length - 1) - k;
    const r = prof[k]![1] + (prof[Math.min(prof.length - 1, k + 1)]![1] - prof[k]![1]) * f;
    const a = u * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r, c.ovaryH * v];
  };
  const tris = bakeGrid(
    b,
    c.ovarySegs,
    prof.length - 1,
    lathe,
    [0, 0, c.ovaryH * 0.5],
    c.ovaryR,
    0,
    0,
    1,
    POPPY_OVARY,
    0
  );
  const crown = (u: number, v: number): Vec3 => {
    const a = u * Math.PI * 2;
    /* The crown is a funnel, not a disc that starts at the axis. Clamping the radius
     * (max(0.03, v)) is NOT enough: bakeGrid takes the normal from a central difference
     * in v, and a FLAT inner ring makes that difference a zero vector, so normalize()
     * returns NaN, the whole inner 42% of the crown shaded NaN and rendered as a black
     * hole. A radius that is affine in v keeps dv non-zero at every ring. */
    const r = c.crownR * (0.03 + 0.97 * v);
    return [Math.cos(a) * r, Math.sin(a) * r, c.ovaryH + c.crownRise];
  };
  return (
    tris +
    bakeGrid(b, c.ovarySegs, 2, crown, [0, 0, c.ovaryH], c.crownR, 0, 0, 1, POPPY_CROWN, 0.5, true)
  );
}

/** the bud: a pale hairy ovoid nodding on a hooked crook, off to one side and below
 * the open head (the brief's "nodding on a hooked crook"). */
function bakeBud(c: NearHeadPoppyConfig, b: PoppyBake): number {
  const nod = (c.budNodDeg * Math.PI) / 180;
  const off: Vec3 = [0, c.budOffsetR, c.budOffsetZ];
  const ovoid = (u: number, v: number): Vec3 => {
    const a = u * Math.PI * 2;
    const r = c.budR * Math.sin(v * Math.PI * 0.92 + 0.12);
    const p: Vec3 = [Math.cos(a) * r, Math.sin(a) * r, (v - 0.5) * c.budLen];
    const q: Vec3 = [p[0], p[1] * Math.cos(nod) - p[2] * Math.sin(nod), p[1] * Math.sin(nod) + p[2] * Math.cos(nod)];
    return [q[0] + off[0], q[1] + off[1], q[2] + off[2]];
  };
  const budAz = (c.budAzimDeg * Math.PI) / 180;
  const tris = bakeGrid(b, c.budSegs, c.budRows, ovoid, off, c.budLen, budAz, 0, 1, POPPY_BUD, 7);
  /* TWO crossed ribbons, not one. A single strip is a plank: seen along its own
   * normal it is a flat bar and seen edge-on it disappears, which is what the bud
   * plate showed. The second copy carries its width along the radial instead of the
   * head axis, so from any azimuth the crook reads as a stalk (6 tris for it). */
  const crookArm = (v: number): number => c.budOffsetR * (1 - v) + c.budCrook * v * v;
  const crookZ = (u: number, v: number): Vec3 => [
    crookArm(v),
    0,
    c.budOffsetZ * (1 - v) + (u - 0.5) * 2 * c.crookHalfWidth
  ];
  const crookR = (u: number, v: number): Vec3 => [
    crookArm(v) + (u - 0.5) * 2 * c.crookHalfWidth,
    0,
    c.budOffsetZ * (1 - v)
  ];
  return (
    tris +
    bakeGrid(b, 1, 3, crookZ, off, c.budOffsetR, budAz, 0, 0.9, POPPY_CROOK, 8) +
    bakeGrid(b, 1, 3, crookR, off, c.budOffsetR, budAz, 0, 0.9, POPPY_CROOK, 8)
  );
}

export function createNearHeadPoppyTemplate(
  c: NearHeadPoppyConfig = NEAR_HEAD_POPPY_V1
): NearHeadPoppyTemplate {
  const petalTris = c.petalCount * (c.segsAcross * c.segsUp * 2);
  const stamenTris = c.stamenCount * (c.stamenSegs * 2 + 2);
  const ovaryTris = c.ovarySegs * 3 * 2 + c.ovarySegs * 2 * 2;
  /* the bud and its crook are ALWAYS baked: hiding them is uBud's job (the shader
   * collapses their local position to the head axis), because one instanced draw
   * cannot change its vertex count between two plants standing side by side. */
  const budTris = c.budSegs * c.budRows * 2 + 1 * 3 * 2 + 1 * 3 * 2;
  const nVert =
    c.petalCount * (c.segsAcross + 1) * (c.segsUp + 1) +
    c.stamenCount * ((c.stamenSegs + 1) * 2 + 4) +
    c.ovarySegs * 3 * 2 +
    (c.ovarySegs + 1) * 3 +
    (c.budSegs + 1) * (c.budRows + 1) + 2 * 4 + 2 * 4;
  const pos = new Float32Array(nVert * 3);
  const nrm = new Float32Array(nVert * 3);
  const centre = new Float32Array(nVert * 3);
  const misc = new Float32Array(nVert * 4);
  const strap = new Float32Array(nVert);
  const card = new Float32Array(nVert * 2);
  const radial = new Float32Array(nVert * 4);
  const idx: number[] = [];
  const bake: PoppyBake = { v: 0, pos, nrm, centre, misc, strap, card, radial, idx };
  for (let i = 0; i < c.petalCount; i++) {
    const az = (i / c.petalCount) * Math.PI * 2;
    bakePetal(c, i, ((i % 2 === 0 ? c.tiltOutDeg : c.tiltInDeg) * Math.PI) / 180, az, bake);
  }
  bakeStamens(c, bake);
  bakeOvary(c, bake);
  bakeBud(c, bake);

  const bgeo = new THREE.InstancedBufferGeometry();
  bgeo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, bake.v * 3), 3));
  bgeo.setAttribute('aStrap', new THREE.BufferAttribute(strap.subarray(0, bake.v), 1));
  bgeo.setAttribute('aCard', new THREE.BufferAttribute(card.subarray(0, bake.v * 2), 2));
  bgeo.setAttribute('aCentre', new THREE.BufferAttribute(centre.subarray(0, bake.v * 3), 3));
  bgeo.setAttribute('aNormal', new THREE.BufferAttribute(nrm.subarray(0, bake.v * 3), 3));
  bgeo.setAttribute('aMisc', new THREE.BufferAttribute(misc.subarray(0, bake.v * 4), 4));
  bgeo.setAttribute('aRK', new THREE.BufferAttribute(radial.subarray(0, bake.v * 4), 4));
  bgeo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  const block = createNearHeadInstanceBlock(bgeo, hzOn() ? HORIZON_RULE_V1.flowerHeadCap : 256);
  return {
    ...block,
    petals: c.petalCount,
    stamens: c.stamenCount,
    triangles: petalTris + stamenTris + ovaryTris + budTris
  };
}
