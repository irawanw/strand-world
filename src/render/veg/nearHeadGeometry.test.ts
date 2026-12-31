/* nearHeadGeometry.test.ts - the unit head template's shape invariants.
 * Purpose: the near daisy head is drawn by a vertex shader that REBUILDS this
 *   template per instance from the same config fractions, so nothing here is
 *   checked at runtime: if the proportions drift, the rays stop piercing the rim
 *   cleanly, the pitch stops crossing them, or the rim bullets fall off the dome,
 *   the head still renders - as a wrong shape. So this pins the geometry the
 *   shader promises: the counts the tris gate quotes, the disc's SUPERELLIPSE
 *   meridian, that a floret leaves the head INSIDE the disc rim (under the dome,
 *   so the crown closes the annulus), that the mean pitch of the window is what
 *   the template bakes (a rigid rotation about the root, so the tip lands where
 *   the shader's hash-jittered pitch will swing around it), that the fold sinks
 *   the midrib and the wave moves the edges, that the bullets stand on the rim,
 *   that the azimuth grid wraps without a duplicated seam column, that the index
 *   buffer stays in range, and that a rebuild is deterministic.
 * Inputs: createNearHeadTemplate()/nearHeadCounts() and NEAR_HEAD_V1.
 * Outputs: pass/fail.
 * How to change safely: the assertions read the CONFIG numbers, never copies of
 *   them; a deliberate shape change updates the config and this file together. */
import { describe, expect, it } from 'vitest';
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import {
  createNearHeadTemplate,
  nearHeadCounts,
  petalBend,
  petalWidthProfile
} from './nearHeadGeometry';

const tpl = createNearHeadTemplate();
const pos = tpl.bgeo.getAttribute('position').array as Float32Array;
const layer = tpl.bgeo.getAttribute('aLayer').array as Float32Array;
const petal = tpl.bgeo.getAttribute('aPetal').array as Float32Array;
const tAttr = tpl.bgeo.getAttribute('aT').array as Float32Array;
const azim = tpl.bgeo.getAttribute('aAzim').array as Float32Array;
const sideAttr = tpl.bgeo.getAttribute('aSide').array as Float32Array;
const index = tpl.bgeo.getIndex()!.array as Uint16Array;
const c = NEAR_HEAD_V1;

/* The emission order the template and the vertex shader agree on: dome, lower
 * rays, upper rays, rim bullets, collar, calyx. */
const domeVerts = (c.domeRings + 1) * c.domeSides;
const stationVerts = c.petalSegments + 1;
const lowerVerts = c.petalsLower * stationVerts * 3;
const upperVerts = c.petalsUpper * stationVerts * 3;
const lowerEnd = domeVerts + lowerVerts;
const upperEnd = lowerEnd + upperVerts;
const bulletVerts = c.bulletRimCount * 8;
const bulletEnd = upperEnd + bulletVerts;

/** The dome occupies the first (rings + 1) * sides vertices, row-major. */
function domeVertex(ring: number, col: number): number {
  return (ring * c.domeSides + col) * 3;
}
/** One floret's station vertex; `side` is -1 (edge), 0 (midrib), 1 (edge). */
function floretVertex(layerIdx: number, petalIdx: number, station: number, side: number): number {
  const petalsBefore = layerIdx > 0 ? c.petalsLower : 0;
  const base = domeVerts + (petalsBefore + petalIdx) * stationVerts * 3;
  return (base + station * 3 + (side + 1)) * 3;
}
/** One bullet's vertex: quad (0 azimuthal, 1 in the radial plane), end, side. */
function bulletVertex(i: number, quad: number, end: number, side: number): number {
  return (upperEnd + i * 8 + quad * 4 + end * 2 + (side > 0 ? 1 : 0)) * 3;
}
const radial = (i: number): number => Math.hypot(pos[i]!, pos[i + 1]!);
const height = (i: number): number => pos[i + 2]!;
/** signed distance from the ray at angle `yaw`, in the disc's own plane */
const lateralFrom = (i: number, yaw: number): number =>
  -pos[i]! * Math.sin(yaw) + pos[i + 1]! * Math.cos(yaw);
/** the component ALONG that ray: the wave moves a strap's edges sideways, so a
 * plain hypot would read the wave as extra radius */
const radialFrom = (i: number, yaw: number): number =>
  pos[i]! * Math.cos(yaw) + pos[i + 1]! * Math.sin(yaw);
/** the ray of one floret, as the builder lays them out */
function floretYaw(petalIdx: number, layerIdx: number): number {
  const nP = layerIdx === 0 ? c.petalsLower : c.petalsUpper;
  const halfStep = layerIdx === 0 ? 0 : 0.5 / nP;
  return ((petalIdx + halfStep) / nP) * Math.PI * 2;
}
const lateral = (i: number, petalIdx: number, layerIdx: number): number =>
  lateralFrom(i, floretYaw(petalIdx, layerIdx));
const bulletYaw = (i: number): number => (i / c.bulletRimCount) * Math.PI * 2;
/** the dome's own height over the disc plane at radius r: the meridian
 * (r/R)^p + (z/H)^2 = 1 solved for z */
const domeHeightAt = (r: number): number =>
  c.domeLiftFrac *
  Math.sqrt(Math.max(0, 1 - Math.pow(r / c.domeRadiusFrac, c.domeSuperP)));

describe('near head template', () => {
  it('emits the counts the tris gate quotes', () => {
    const counts = nearHeadCounts(c);
    expect(pos.length / 3).toBe(counts.vertices);
    expect(index.length / 3).toBe(counts.tris);
    expect(tpl.trisPerHead).toBe(counts.tris);
    // the head's triangle budget: 5 dome rings at 48 columns, 7 stations, 30
    // rays, the bullet rim and the two parts under the disc. maxInstances is the
    // cap that keeps the instanced draw inside the 420k forb tris gate.
    expect(counts.tris).toBeLessThanOrEqual(1600);
    expect(counts.tris * c.maxInstances).toBeLessThanOrEqual(420_000);
  });

  it('closes the head under the rays and keeps the crown a crown', () => {
    // The straps are NARROW on purpose, so what matters is that whatever a
    // viewer sees through a gap is disc or collar, never ground: the roots
    // start inside the disc rim, and the collar reaches past the root circle.
    expect(c.petalRootFrac).toBeLessThanOrEqual(c.domeRadiusFrac);
    expect(c.collarOuterFrac).toBeGreaterThanOrEqual(c.petalRootFrac);
    /* Tip coverage at the tip radius, WITH the leaf taper (petalWidthProfile(1)
     * = petalTipTaper): the ring is 24 x 2 x 0.105 x 0.8 / (2 pi x 1.0) = 0.64 -
     * sky between the tips (daisy_pexels.jpg), not a windmill, and the straps
     * still cross because the full width (0.105) is 0.8 of the pitch at r 0.5
     * (0.131) and each ray's own pitch swings it over its neighbour. */
    const coverage = (n: number, scale: number): number =>
      (n * 2 * c.petalWidthFrac * petalWidthProfile(1)) /
      (2 * Math.PI * (c.petalRootFrac + c.petalLengthFrac * scale));
    expect(coverage(c.petalsLower, 1)).toBeGreaterThanOrEqual(0.45);
    expect(coverage(c.petalsLower, 1)).toBeLessThanOrEqual(1.0);
    if (c.petalsUpper > 0) {
      expect(coverage(c.petalsUpper, c.upperScale)).toBeGreaterThanOrEqual(0.3);
      expect(coverage(c.petalsUpper, c.upperScale)).toBeLessThanOrEqual(1.0);
      // the second ring must REACH: short straps read as stubs (the g13 review)
      expect(c.upperScale).toBeGreaterThanOrEqual(0.8);
    }
  });

  it('raises the disc as one smooth half ellipsoid, not a plateau', () => {
    expect(c.domeSuperP).toBeGreaterThan(2);
    for (let s = 0; s < c.domeSides; s++) {
      const i = domeVertex(0, s);
      expect(radial(i)).toBeCloseTo(c.domeRadiusFrac, 6);
      expect(height(i)).toBeCloseTo(0, 6);
    }
    // an interior ring follows (r/R)^p + (z/H)^2 = 1 exactly
    for (let r = 1; r < c.domeRings; r++) {
      const t = r / c.domeRings;
      const sup = Math.pow(1 - t * t, 1 / c.domeSuperP);
      for (let s = 0; s < c.domeSides; s++) {
        const i = domeVertex(r, s);
        expect(radial(i)).toBeCloseTo(c.domeRadiusFrac * sup, 6);
        expect(height(i)).toBeCloseTo(c.domeLiftFrac * t, 6);
      }
    }
    for (let s = 0; s < c.domeSides; s++) {
      const i = domeVertex(c.domeRings, s);
      expect(radial(i)).toBeCloseTo(0, 6);
      expect(height(i)).toBeCloseTo(c.domeLiftFrac, 6);
    }
    // the flank is a SMOOTH curve where the rays leave (no plateau, no step at
    // the rim): at the root radius the cap already stands a good part of its own
    // height, and the bullets break that curve up rather than hiding it.
    expect(domeHeightAt(c.petalRootFrac)).toBeGreaterThan(0.3 * c.domeLiftFrac);
    expect(domeHeightAt(c.petalRootFrac)).toBeLessThan(c.domeLiftFrac);
  });

  it('wraps the azimuth grid without a duplicated seam column', () => {
    const cols = new Set<number>();
    for (let s = 0; s < c.domeSides; s++) cols.add(azim[s]!);
    expect(cols.size).toBe(c.domeSides);
    expect(Math.min(...cols)).toBe(0);
    expect(Math.max(...cols)).toBeLessThan(1);
  });

  it('starts every ray floret inside the disc rim, under the dome', () => {
    // the crown must CLOSE the annulus: a root outside the rim leaves a ring of
    // air between disc and rays and the ground shows through the head.
    expect(c.petalRootFrac).toBeLessThan(c.domeRadiusFrac);
    // at the root radius the dome's own surface stands this far over the plane;
    // both layers start below it, so a ray is hidden until it pierces the rim.
    const domeHAtRoot = domeHeightAt(c.petalRootFrac);
    expect(-c.lowerDropFrac).toBeLessThan(domeHAtRoot);
    expect(c.upperLiftFrac).toBeLessThan(domeHAtRoot);
    for (const [layerIdx, nP] of [
      [0, c.petalsLower],
      [1, c.petalsUpper]
    ] as const) {
      for (let p = 0; p < nP; p++) {
        // upperScale shortens a floret but never moves its root, and a rigid
        // pitch about the root cannot move it either
        expect(radial(floretVertex(layerIdx, p, 0, 1))).toBeCloseTo(c.petalRootFrac, 6);
        expect(height(floretVertex(layerIdx, p, 0, 0))).toBeCloseTo(
          layerIdx === 0 ? -c.lowerDropFrac : c.upperLiftFrac,
          6
        );
      }
    }
  });

  it('tags every vertex with the part and station the shaders branch on', () => {
    const allSame = (arr: ArrayLike<number>, from: number, to: number, v: number): boolean => {
      for (let i = from; i < to; i++) if (arr[i] !== v) return false;
      return true;
    };
    expect(allSame(layer, 0, domeVerts, 0)).toBe(true);
    expect(allSame(layer, domeVerts, lowerEnd, 1)).toBe(true);
    expect(allSame(layer, lowerEnd, upperEnd, 2)).toBe(true);
    // the bullets come before the two parts under the head, and carry their own
    // layer so the fragment shader can paint them as gold, not as rays
    expect(allSame(layer, upperEnd, bulletEnd, 5)).toBe(true);
    expect(allSame(layer, bulletEnd, layer.length - 2 * c.collarSides, 3)).toBe(true);
    expect(allSame(layer, layer.length - 2 * c.calyxBracts, layer.length, 4)).toBe(true);
    const stride = stationVerts * 3;
    for (let p = 0; p < c.petalsLower; p++) {
      const first = domeVerts + p * stride;
      // the frag's notch hash and the vertex yaw both key on aPetal
      expect(petal[first]).toBe(p);
      expect(tAttr[first]).toBe(0);
      expect(tAttr[first + c.petalSegments * 3]).toBeCloseTo(1, 6);
      // three vertices across: edge, midrib, edge - the fold is geometry
      expect([sideAttr[first]!, sideAttr[first + 1]!, sideAttr[first + 2]!]).toEqual([-1, 0, 1]);
    }
    for (let i = 0; i < c.bulletRimCount; i++) {
      for (const quad of [0, 1]) {
        for (const end of [0, 1]) {
          for (const side of [-1, 1]) {
            const v = upperEnd + i * 8 + quad * 4 + end * 2 + (side > 0 ? 1 : 0);
            // aSide carries the quad AND the side: +-1 the azimuthal pair,
            // +-2 the one in the axis-and-radius plane
            expect(sideAttr[v]).toBe(side * (quad + 1));
            expect(tAttr[v]).toBe(end);
            expect(petal[v]).toBe(i);
          }
        }
      }
    }
  });

});

/** The SHAPE the mean ray takes: the numbers the vertex shader hashes about, so
 * the template and the shader must agree on every one of them. */
describe('near head mean shape', () => {
  it('pitches every ray by the window mean and keeps the arc inside it', () => {
    const layers = ([0, 1] as const).filter((l) => (l === 0 ? c.petalsLower : c.petalsUpper) > 0);
    // the template bakes the MIDDLE of the window; the shader hashes around it
    const pitch = ((c.petalPitchMinDeg + c.petalPitchMaxDeg) * 0.5 * Math.PI) / 180;
    expect(c.petalPitchMaxDeg).toBeGreaterThan(c.petalPitchMinDeg);
    for (const layerIdx of layers) {
      const sc = layerIdx === 0 ? 1 : c.upperScale;
      const zOff = layerIdx === 0 ? -c.lowerDropFrac : c.upperLiftFrac;
      const len = c.petalLengthFrac * sc;
      /* The midrib at the tip: the bend is 1 there, so the arc term is sin(pi)
       * = 0 and only the droop is left; the whole strap then rotates rigidly
       * about its root by the pitch, and the fold sinks the midrib by fold * w.
       * Every term is config-only, which is what makes this a real check of the
       * rotation and the crease, not of the builder. */
      const tipMid = floretVertex(layerIdx, 0, c.petalSegments, 0);
      const tipRadial =
        c.petalRootFrac + (len * Math.cos(pitch) - c.petalDroopFrac * sc * Math.sin(pitch));
      expect(radial(tipMid)).toBeCloseTo(tipRadial, 5);
      const foldSink = c.petalFoldFrac * c.petalWidthFrac * sc * petalWidthProfile(1);
      expect(height(tipMid)).toBeCloseTo(
        zOff + len * Math.sin(pitch) - c.petalDroopFrac * sc * Math.cos(pitch) - foldSink,
        5
      );
      // a ray still reaches: the tips land on the head's own radius
      expect(radial(tipMid)).toBeGreaterThan(c.petalRootFrac);
      /* An interior station arcs above the straight root-to-tip line: the bend
       * lives in the outer half, so the crown stays open and flat rather than a
       * parasol (the g14 "clumped down" note). */
      const heights: number[] = [];
      for (let st = 0; st <= c.petalSegments; st++) {
        heights.push(height(floretVertex(layerIdx, 0, st, 0)));
      }
      const tipH = heights[heights.length - 1]!;
      const bump = Math.max(
        ...heights.slice(1, -1).map((h, k) => {
          const t = (k + 1) / c.petalSegments;
          return h - (heights[0]! + (tipH - heights[0]!) * t);
        })
      );
      expect(bump).toBeGreaterThan(0);
      // and the arc never lifts a ray into a parasol
      const peak = Math.max(...heights.slice(1, -1));
      expect(peak).toBeLessThanOrEqual(zOff + c.petalArcFrac * sc + 1e-6);
    }
  });

  it('folds the midrib below the edges and waves the edges along the length', () => {
    const sc = 1;
    const zOff = -c.lowerDropFrac;
    for (let st = 1; st <= c.petalSegments; st++) {
      const t = st / c.petalSegments;
      const w = c.petalWidthFrac * sc * petalWidthProfile(t);
      const mid = floretVertex(0, 0, st, 0);
      const left = floretVertex(0, 0, st, -1);
      const right = floretVertex(0, 0, st, 1);
      // the V: both edges sit fold * w ABOVE the midrib
      expect(height(left) - height(mid)).toBeCloseTo(c.petalFoldFrac * w, 5);
      expect(height(right) - height(mid)).toBeCloseTo(c.petalFoldFrac * w, 5);
      // the midrib stays ON the ray's own radial line; the wave moves the edges
      expect(Math.abs(lateral(mid, 0, 0))).toBeLessThan(1e-6);
      const wave = c.petalWaveFrac * Math.sin(Math.PI * 3 * t);
      expect((lateral(left, 0, 0) + lateral(right, 0, 0)) / 2).toBeCloseTo(wave, 5);
      // the two edges stay one full width apart (the wave shears, it does not pinch)
      expect(lateral(right, 0, 0) - lateral(left, 0, 0)).toBeCloseTo(2 * w, 5);
    }
    // the fold is a real crease, not a rounding: deeper than a tenth of the width
    expect(c.petalFoldFrac).toBeGreaterThanOrEqual(0.1);
    expect(zOff).toBeLessThan(0);
  });

  it('stands a ring of real bullets on the dome rim', () => {
    expect(c.bulletRimCount).toBeGreaterThanOrEqual(24);
    for (let i = 0; i < c.bulletRimCount; i++) {
      const yaw = bulletYaw(i);
      const base = bulletVertex(i, 0, 0, 1);
      const tip = bulletVertex(i, 0, 1, 1);
      // the base sits ON the dome's flank at its widest circle (the constant is
      // mirrored in forbHead.vert.glsl bulletRing), so the ring leans out over the
      // silhouette edge
      expect(radialFrom(base, yaw)).toBeCloseTo(c.domeRadiusFrac * 0.98, 6);
      expect(radialFrom(base, yaw)).toBeLessThan(c.domeRadiusFrac);
      // and at the superellipse's own height for r = 0.98 R
      expect(height(base)).toBeCloseTo(
        c.domeLiftFrac * Math.pow(1 - Math.pow(0.98, c.domeSuperP), 1 / c.domeSuperP),
        6
      );
      // and the bullet stands UP and OUT of it, breaking the silhouette
      expect(height(tip)).toBeGreaterThan(height(base) + c.bulletRimSizeFrac * 0.5);
      expect(radialFrom(tip, yaw)).toBeGreaterThan(radialFrom(base, yaw));
      /* The two quads are CROSSED: the azimuthal one (aSide +-1) is offset
       * sideways with both ends at the same radius, the other (aSide +-2) lies in
       * the radial plane and offsets in HEIGHT instead. Two coplanar quads would
       * read as one flat card. */
      expect(Math.abs(lateralFrom(bulletVertex(i, 0, 0, 1), yaw))).toBeGreaterThan(
        c.bulletRimSizeFrac * 0.2
      );
      expect(Math.abs(lateralFrom(bulletVertex(i, 1, 0, 1), yaw))).toBeLessThan(1e-5);
      expect(Math.abs(height(bulletVertex(i, 1, 0, 1)) - height(bulletVertex(i, 1, 0, -1)))).toBeGreaterThan(
        c.bulletRimSizeFrac * 0.2
      );
      // the bullet tapers, so the crossed pair reads as a rounded cylinder
      const zHalf = (end: number): number =>
        (pos[bulletVertex(i, 1, end, -1) + 2]! - pos[bulletVertex(i, 1, end, 1) + 2]!) / 2;
      expect(zHalf(1)).toBeLessThan(zHalf(0));
      expect(zHalf(0)).toBeGreaterThan(0);
    }
    // every bullet's azimuth is its own, and none duplicates the seam
    const cols = new Set<number>();
    for (let i = 0; i < c.bulletRimCount; i++) cols.add(azim[upperEnd + i * 8]!);
    expect(cols.size).toBe(c.bulletRimCount);
  });

  it('closes the underside: collar under the ray roots, calyx down to the stem', () => {
    // The side view of the first cut showed grass stars beside the disc and
    // clear air under the dome. The collar is what plugs both, so it has to
    // reach past the ray roots and sit BELOW their root plane.
    const collarBase = bulletEnd * 3;
    const inner = collarBase;
    const outer = collarBase + c.collarSides * 3;
    expect(radial(inner)).toBeCloseTo(c.collarInnerFrac, 6);
    expect(radial(outer)).toBeGreaterThanOrEqual(c.petalRootFrac);
    expect(height(outer)).toBeLessThan(-c.lowerDropFrac);
    // the calyx narrows from under the collar to the stem top, below both
    const calyxBase = outer + c.collarSides * 3;
    // the positions are Float32, so compare with a tolerance, not exactly
    expect(radial(calyxBase)).toBeLessThanOrEqual(c.collarOuterFrac + 1e-6);
    expect(radial(calyxBase + c.calyxBracts * 3)).toBeLessThan(radial(calyxBase));
    expect(height(calyxBase + c.calyxBracts * 3)).toBeLessThan(height(calyxBase));
    // the cup's rim is under the disc plane and under the collar's inner edge,
    // and it OVERLAPS the collar's outer lip, so no daylight can show between
    // the two parts from below
    expect(height(calyxBase)).toBeLessThan(c.collarZInFrac);
    expect(height(calyxBase)).toBeGreaterThan(c.collarZOutFrac);
  });

  it('is a leaf: a wide base that crowds its neighbours, full at petalWideT, tapered tip', () => {
    expect(petalWidthProfile(0)).toBe(0); // the root pinches into the disc
    // the photos: full width at petalWideT...
    expect(petalWidthProfile(c.petalWideT)).toBeCloseTo(1, 6);
    // ...and a LEAF tip, not a paddle (the round cap is cut in the frag, so
    // this taper cannot tie the silhouette to petalSegments)
    expect(petalWidthProfile(1)).toBeCloseTo(c.petalTipTaper, 6);
    /* The root ring: over the first petalRootPinchT of the length the strap
     * rises from nothing to petalRootWidth, which is a SHADE under the full strap
     * so two neighbours do not weld into one paddle at the root circle, but still
     * wide enough that the gap between them cannot show sky. */
    expect(c.petalRootWidth).toBeGreaterThan(0.8);
    expect(c.petalRootWidth).toBeLessThan(1);
    // by the end of the pinch the strap is back at its root width (the spread
    // has begun, so it is a hair above it and still short of the full strap)
    expect(petalWidthProfile(c.petalRootPinchT)).toBeGreaterThan(c.petalRootWidth * 0.99);
    expect(petalWidthProfile(c.petalRootPinchT)).toBeLessThan(1);
    expect(petalWidthProfile(0.3)).toBeGreaterThan(0.9);
    // monotonic tapering from petalWideT to the tip
    expect(petalWidthProfile(0.8)).toBeLessThan(petalWidthProfile(c.petalWideT));
    expect(petalWidthProfile(1)).toBeLessThan(petalWidthProfile(0.8));
    // and the root is never the thin sliver that let grass show between rays
    expect(petalWidthProfile(0.45)).toBeGreaterThan(0.9);
    // the bend is the outer half only, so the root half leaves the head level
    expect(petalBend(0.4)).toBe(0);
    expect(petalBend(1)).toBe(1);
  });

  it('indexes only vertices it has, in one mesh', () => {
    const verts = pos.length / 3;
    let maxIndex = 0;
    for (const i of index) maxIndex = Math.max(maxIndex, i);
    expect(maxIndex).toBeLessThan(verts);
    // every vertex is referenced: an orphan would mean the builder and the
    // count formula disagree about the layout
    const used = new Set<number>();
    for (const i of index) used.add(i);
    expect(used.size).toBe(verts);
  });

  it('builds the same shape twice (deterministic template)', () => {
    const again = createNearHeadTemplate();
    expect(Array.from(again.bgeo.getAttribute('position').array as Float32Array)).toEqual(
      Array.from(pos)
    );
    expect(Array.from(again.bgeo.getIndex()!.array as Uint16Array)).toEqual(Array.from(index));
  });
});
