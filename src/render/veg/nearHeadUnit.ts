/* nearHeadUnit.ts - PURE unit-head builder shared by the live near daisy mesh
 * (render/veg/nearHeadGeometry.ts) and the cheap PT.16 oxeye flower
 * (veg/pt/treegenCheap/flowers.js via surfaces.js headMesh).
 * No three import: runs in the pt worker. Outputs plain number arrays in the
 * head's own frame, in head-RADIUS units (X,Y = disc plane, +Z = face normal,
 * origin = disc centre; nearHeadGeometry.ts header has the full convention).
 * Inputs: NearHeadConfig (defaults NEAR_HEAD_V1). Outputs: pos/idx/layer/petal
 * /t/azim/side arrays, checked against nearHeadCounts. The live mesh's behaviour
 * is unchanged: nearHeadGeometry.ts just wraps this unit in BufferAttributes. */
import { NEAR_HEAD_V1 } from '../../config/forbNearHead';
import type { NearHeadConfig } from '../../config/forbNearHeadTypes';

/** The live shader's hash12 (shaders/lib/hash.glsl) as plain JS: integer mix on
 *  the 16-bit wrapped lattice cell, exact and worker-safe. */
export function hash12(x: number, y: number): number {
  const ix = Math.floor(x) & 0xffff, iy = Math.floor(y) & 0xffff;
  let ux = (Math.imul(ix, 1664525) + 1013904223 + Math.imul(iy, 31)) >>> 0;
  ux ^= ux >>> 16; ux = Math.imul(ux, 0x7feb352d) >>> 0; ux ^= ux >>> 15;
  ux = Math.imul(ux, 0x846ca68b) >>> 0; ux ^= ux >>> 16;
  return ux / 4294967295;
}

/** The strap profile - a LEAF, not a rectangle:
 *   w(t) = mix(rootWidth, 1, smoothstep(0, wideT, t))
 *        * min(1, t / pinchT)
 *        * mix(1, tipTaper, smoothstep(wideT, 1, t))
 * The 11-07 side plate showed green holes between the rays: at 18 petals the
 * spacing at radius 0.45 is 0.157 head-radii, and the old curve (0.55 at the
 * root, full width to the tip) was too thin there. The numbers are config so the
 * vertex shader's rebuild and this curve cannot drift apart. The round tip is NOT
 * here: it is cut in the fragment shader (petalTipRoundFrac), so the silhouette
 * stays round whatever `petalSegments` is. */
export function petalWidthProfile(t: number): number {
  const c = NEAR_HEAD_V1;
  const wide = Math.min(1, Math.max(0, t / c.petalWideT));
  const taper = Math.min(1, Math.max(0, (t - c.petalWideT) / (1 - c.petalWideT)));
  const s = wide * wide * (3 - 2 * wide);
  const k = taper * taper * (3 - 2 * taper);
  const spread = c.petalRootWidth + (1 - c.petalRootWidth) * s;
  return spread * Math.min(1, t / c.petalRootPinchT) * (1 + (c.petalTipTaper - 1) * k);
}

/** The height profile's parameter: the bend lives in the OUTER half of the ray
 * only, so the inner half lies dead flat against the disc - the photos show the
 * rays leaving the head level and turning only near the end, never a lampshade.
 * s(t) = clamp(2t - 1, 0, 1), ds/dt = 2 inside the band, which is what the
 * shader's exact dh/dt needs. */
export function petalBend(t: number): number {
  return Math.min(1, Math.max(0, 2 * t - 1));
}

/** Vertex/triangle counts for a config: asserted against what the builder
 * emits, and quoted in the tris gate. */
export function nearHeadCounts(c: NearHeadConfig): { vertices: number; tris: number } {
  const domeVerts = (c.domeRings + 1) * c.domeSides;
  const petals = c.petalsLower + c.petalsUpper;
  // three vertices across a strap (edge, midrib, edge) so the fold is geometry
  const petalVerts = petals * (c.petalSegments + 1) * 3;
  const petalTris = petals * c.petalSegments * 4;
  // the rim ring: two crossed quads per bullet = 4 tris, the bumpy edge
  const bulletVerts = c.bulletRimCount * 8;
  const bulletTris = c.bulletRimCount * 4;
  // the collar and the calyx are one band of quads each
  const underVerts = 2 * (c.collarSides + c.calyxBracts);
  const underTris = (c.collarSides + c.calyxBracts) * 2;
  return {
    vertices: domeVerts + petalVerts + bulletVerts + underVerts,
    tris: c.domeRings * c.domeSides * 2 + petalTris + bulletTris + underTris
  };
}

interface Builder {
  layer: number[];
  petal: number[];
  t: number[];
  azim: number[];
  side: number[];
  pos: number[];
  idx: number[];
}

/** The dome (aLayer 0): `domeRings` bands from the rim (t = 0, in the disc
 * plane) to the pole (t = 1, at domeLiftFrac above it), `domeSides` columns with
 * wraparound. The meridian is `(r/R)^p + (z/H)^2 = 1` - one smooth half-ellipsoid
 * (p = 2.2), so there is no plateau and no step at the rim; the old
 * `|r/R|^p + |z/H|^p = 1` with p = 3.2 had a flat top ringed by a near-vertical
 * flank, which read as a cheese wheel (11-07 review). The vertex shader rebuilds
 * the same curve and the same gradient normal. */
function emitDome(b: Builder, c: NearHeadConfig): void {
  for (let r = 0; r <= c.domeRings; r++) {
    const t = r / c.domeRings;
    const sup = Math.pow(Math.max(0, 1 - t * t), 1 / c.domeSuperP);
    const radial = c.domeRadiusFrac * sup;
    const lift = c.domeLiftFrac * t;
    for (let s = 0; s < c.domeSides; s++) {
      const az = (s / c.domeSides) * Math.PI * 2;
      b.layer.push(0);
      b.petal.push(s);
      b.t.push(t);
      b.azim.push(s / c.domeSides);
      b.side.push(0);
      b.pos.push(radial * Math.cos(az), radial * Math.sin(az), lift);
    }
  }
  // one band of quads per ring, columns wrapping (no duplicated seam column);
  // the top ring sits on the pole, so its quads are triangles already.
  for (let r = 0; r < c.domeRings; r++) {
    for (let s = 0; s < c.domeSides; s++) {
      const s2 = (s + 1) % c.domeSides;
      const c0 = r * c.domeSides + s;
      const c1 = r * c.domeSides + s2;
      const n0 = (r + 1) * c.domeSides + s;
      const n1 = (r + 1) * c.domeSides + s2;
      b.idx.push(c0, c1, n1, c0, n1, n0);
    }
  }
}

/** One ray's own parameters - forbHead.vert.glsl rayParams()/rayFloret()'s per-ray
 * hashes, same keys and formulas. Without a seed: the MEAN shape the live template
 * bakes (its vertex shader adds the jitter per instance); with one: the jitter
 * itself, baked (the cheap oxeye head). */
function rayParams(c: NearHeadConfig, p: number, layerVal: number, sc: number,
  baseYaw: number, meanPitch: number, seedKey?: number) {
  const mean = {
    yaw: baseYaw, len: c.petalLengthFrac * sc, arc: c.petalArcFrac * sc,
    droop: c.petalDroopFrac * sc, pitchP: meanPitch, fold: c.petalFoldFrac,
    shingle: ((p % 2) - 0.5) * 2 * c.petalShingleFrac,
    rollRate: 0, curlAmp: 0, widthJit: 1, h5: 0, waveAmp: c.petalWaveFrac
  };
  if (seedKey === undefined) return mean;
  const h1 = hash12(seedKey, p * 1.31 + layerVal * 37.0);
  const h2 = hash12(seedKey, p * 2.17 + layerVal * 19.0 + 5.0);
  const h4 = hash12(seedKey, p * 5.31 + layerVal * 13.0 + 7.0);
  const h5 = hash12(seedKey, p * 7.77 + layerVal * 29.0 + 3.0);
  const sHash = hash12(seedKey, p * 7.7 + layerVal * 13.0);
  const lHash = hash12(seedKey, p * 2.9 + layerVal * 31.0);
  const hs = hash12(0.5, p * 4.77 + layerVal * 71.0 + 3.0);
  return {
    ...mean,
    yaw: baseYaw + (h1 - 0.5) * c.petalYawJitterRad,
    len: c.petalLengthFrac * sc * (1 + (h2 - 0.5) * c.lengthJitter) * (0.85 + 0.3 * lHash),
    droop: c.petalDroopFrac * sc * (1 + (h1 - 0.5) * 2 * c.droopJitter),
    // radians(mix(min, max, h4)), the shader's own window
    pitchP: (c.petalPitchMinDeg + (c.petalPitchMaxDeg - c.petalPitchMinDeg) * h4) * Math.PI / 180,
    fold: h5 >= 1 - c.petalFoldMoreShare ? c.petalFoldMaxFrac : c.petalFoldFrac,
    shingle: ((p % 2) - 0.5) * 2 * c.petalShingleFrac * (0.7 + 0.6 * hs),
    rollRate: c.petalRollJitterRad * (h2 - 0.5) * (0.7 + 0.6 * sHash),
    curlAmp: c.petalCurlFrac * sc * (h1 - 0.5) * 2,
    widthJit: 0.8 + 0.4 * sHash,
    h5
  };
}

/** The ray-floret ring: `nP` straps of `petalSegments` steps, THREE vertices
 * wide (edge, midrib, edge - the fold is geometry, not a painted crease), each
 * whole strap rotated about the tangent at its root (RANDOM PITCH) so neighbours
 * cross in 3D. Without a seed the template bakes the MEAN shape (the live near
 * mesh's vertex shader applies the per-instance hash on top of exactly these
 * numbers). With a seed the CHEAP oxeye head bakes the shader's own per-petal
 * yaw/length/droop/pitch/fold/roll/curl/width jitter + the elliptical tip cap
 * into the vertices (forbHead.vert.glsl rayFloret / forbHead.frag.glsl cap):
 * without it, 24 identical mean straps read as one circular saw-blade. */
function emitPetalLayer(b: Builder, c: NearHeadConfig, layer: 0 | 1, seedKey?: number): void {
  const nP = layer === 0 ? c.petalsLower : c.petalsUpper;
  const sc = layer === 0 ? 1 : c.upperScale;
  // the two layers share the root radius; they separate along the face normal
  const zOff = layer === 0 ? -c.lowerDropFrac : c.upperLiftFrac;
  const halfStep = layer === 0 ? 0 : 0.5 / nP;
  const meanPitch = ((c.petalPitchMinDeg + c.petalPitchMaxDeg) * 0.5 * Math.PI) / 180;
  const layerVal = layer + 1;
  for (let p = 0; p < nP; p++) {
    const baseYaw = ((p + halfStep) / nP) * Math.PI * 2;
    const root = c.petalRootFrac;
    const wid = c.petalWidthFrac * sc;
    // per-petal jitter values (seeded cheap head) or the mean shape (live unit)
    const { yaw, len, arc, droop, pitchP, fold, shingle, rollRate, curlAmp, widthJit, h5, waveAmp } =
      rayParams(c, p, layerVal, sc, baseYaw, meanPitch, seedKey);
    const cp = Math.cos(pitchP), sp = Math.sin(pitchP);
    const cx = Math.cos(yaw), cy = Math.sin(yaw);
    const ax = -cy, ay = cx;
    const petalStart = b.pos.length / 3;
    const nSeg = c.petalSegments;
    for (let st = 0; st <= nSeg; st++) {
      // even stations, as the live vertex shader's aT: the round END is the
      // atlas alpha cut (flowerPanels.ts paintDaisyRayPanel), not geometry
      const t = st / nSeg;
      for (const side of [-1, 0, 1]) {
        const edge = Math.abs(side) > 0.5;
        const s = petalBend(t);
        const x = len * t;
        const hLocal = arc * Math.sin(Math.PI * s) - droop * s * s * s
          + shingle * t + curlAmp * t * t * t;
        const radial = root + x * cp + hLocal * sp;
        const h = zOff + x * sp + hLocal * cp;
        const w = wid * petalWidthProfile(t) * widthJit;
        const sink = -fold * w;
        const wave = edge ? waveAmp * Math.sin(Math.PI * 3 * t + 2 * Math.PI * h5) : 0;
        const roll = rollRate * t;
        const q = side * w + wave;
        const across = q * Math.cos(roll);
        const z = h - q * Math.sin(roll) + (side === 0 ? sink : 0);
        b.layer.push(layer + 1);
        b.petal.push(p);
        b.t.push(t);
        b.azim.push(yaw / (Math.PI * 2));
        b.side.push(side);
        b.pos.push(cx * radial + ax * across, cy * radial + ay * across, z);
      }
    }
    for (let st = 0; st < c.petalSegments; st++) {
      const a = petalStart + st * 3;
      b.idx.push(
        a, a + 3, a + 1,
        a + 1, a + 3, a + 4,
        a + 1, a + 4, a + 2,
        a + 2, a + 4, a + 5
      );
    }
  }
}

/** The rim ring (aLayer 5): `bulletRimCount` REAL bullets standing on the dome's
 * rim, two crossed quads each (4 tris), which is what breaks the dome's smooth
 * silhouette into the bumpy edge both photos show. Each bullet is a short
 * rounded cylinder along its own axis: the rim of a superellipse with p > 2 is
 * nearly vertical, so the axis is a hash-blend between the outward radial and
 * the disc's face normal (the shader reads the hash; the template bakes the
 * middle of the lean window). */
function emitBulletRing(b: Builder, c: NearHeadConfig): void {
  // the MEAN of the lean window: the vertex shader hashes a per-head lean
  // about exactly this base (forbHead.vert.glsl bulletRing)
  const axisR = Math.cos(c.bulletRimBaseRad);
  const axisZ = Math.sin(c.bulletRimBaseRad);
  for (let i = 0; i < c.bulletRimCount; i++) {
    const az = (i / c.bulletRimCount) * Math.PI * 2;
    const rx = Math.cos(az);
    const ry = Math.sin(az);
    // the rim sits at the dome's WIDEST circle, ON its flank (the meridian
    // (r/R)^p + (z/H)^2 = 1 gives the height there), so the bullets lean out over
    // the silhouette edge and break it instead of hiding inside the flank
    const f = 0.98;
    const pExp = Math.max(c.domeSuperP, 2.0);
    const rad = c.domeRadiusFrac * f;
    const z = c.domeLiftFrac * Math.pow(Math.max(0, 1 - Math.pow(f, pExp)), 1 / pExp);
    for (let k = 0; k < 2; k++) {
      // u is the bullet's own across direction: azimuthal for k 0, along the
      // axis-and-radius plane for k 1 (the crossed pair)
      const ux = k === 0 ? -ry : rx * axisZ;
      const uy = k === 0 ? rx : ry * axisZ;
      const uz = k === 0 ? 0 : -axisR;
      for (const end of [0, 1]) {
        // the same taper the vertex shader rebuilds
        const hw = c.bulletRimSizeFrac * 0.34 * (1.0 - 0.3 * end);
        for (const side of [-1, 1]) {
          b.layer.push(5);
          b.petal.push(i);
          b.t.push(end);
          b.azim.push(i / c.bulletRimCount);
          // aSide carries both the quad index and the across side: +-1 is the
          // azimuthal quad, +-2 the one in the axis-and-radius plane
          b.side.push((k + 1) * side);
          b.pos.push(
            rx * rad + side * ux * hw + end * axisR * rx * c.bulletRimSizeFrac,
            ry * rad + side * uy * hw + end * axisR * ry * c.bulletRimSizeFrac,
            z + side * uz * hw + end * axisZ * c.bulletRimSizeFrac
          );
        }
      }
    }
    const a = b.pos.length / 3 - 8;
    for (let k = 0; k < 2; k++) {
      const q = a + k * 4;
      b.idx.push(q, q + 2, q + 3, q, q + 3, q + 1);
    }
  }
}

/** One band of quads between two wrapped rings of `sides` vertices, the first
 * ring starting at the absolute vertex index `start`. */
function emitBand(b: Builder, sides: number, start: number): void {
  for (let s = 0; s < sides; s++) {
    const s2 = (s + 1) % sides;
    b.idx.push(
      start + s,
      start + s2,
      start + sides + s2,
      start + s,
      start + sides + s2,
      start + sides + s
    );
  }
}

/** The collar (aLayer 3): a shallow cone of one quad band under the disc, from
 * collarInnerFrac out to collarOuterFrac while sinking to collarZOutFrac - just
 * under the ray roots, so no grass shows between the disc rim and the crown. */
function emitCollar(b: Builder, c: NearHeadConfig): void {
  const start = b.pos.length / 3;
  for (let ring = 0; ring <= 1; ring++) {
    const rad = ring === 0 ? c.collarInnerFrac : c.collarOuterFrac;
    const z = ring === 0 ? c.collarZInFrac : c.collarZOutFrac;
    for (let s = 0; s < c.collarSides; s++) {
      const az = (s / c.collarSides) * Math.PI * 2;
      b.layer.push(3);
      b.petal.push(s);
      b.t.push(ring);
      b.azim.push(s / c.collarSides);
      b.side.push(0);
      b.pos.push(rad * Math.cos(az), rad * Math.sin(az), z);
    }
  }
  /* NOT emitBand: that winding faces -Z, which is right for the calyx cup but
   * made the collar a plate you can only see from BELOW - from above it was
   * culled and the sky showed through the gaps between the ray roots as a black
   * star. This order faces +Z: the plate the crown sits on. */
  const sides = c.collarSides;
  for (let s = 0; s < sides; s++) {
    const s2 = (s + 1) % sides;
    b.idx.push(start + s, start + sides + s2, start + s2);
    b.idx.push(start + s, start + sides + s, start + sides + s2);
  }
}

/** The calyx (aLayer 4): the receptacle cup, `calyxBracts` quads narrowing from
 * the collar's underside to the stem top - the bracts that join head to stem,
 * read from below and from the side. */
function emitCalyx(b: Builder, c: NearHeadConfig): void {
  const start = b.pos.length / 3;
  for (let ring = 0; ring <= 1; ring++) {
    const rad = ring === 0 ? c.calyxTopFrac : c.calyxStemFrac;
    const z = ring === 0 ? c.calyxTopZFrac : c.calyxStemZFrac;
    for (let s = 0; s < c.calyxBracts; s++) {
      const az = (s / c.calyxBracts) * Math.PI * 2;
      b.layer.push(4);
      b.petal.push(s);
      b.t.push(ring);
      b.azim.push(s / c.calyxBracts);
      b.side.push(0);
      b.pos.push(rad * Math.cos(az), rad * Math.sin(az), z);
    }
  }
  emitBand(b, c.calyxBracts, start);
}


export interface NearHeadUnit {
  pos: number[];
  idx: number[];
  layer: number[];
  petal: number[];
  t: number[];
  azim: number[];
  side: number[];
}

/** Build the unit head: six emits + the count checks. */
export function buildNearHeadUnit(c: NearHeadConfig = NEAR_HEAD_V1, seed?: number): NearHeadUnit {
  const b: Builder = { layer: [], petal: [], t: [], azim: [], side: [], pos: [], idx: [] };
  const seedKey = seed === undefined ? undefined : (seed - Math.floor(seed)) * 4096;
  emitDome(b, c);
  emitPetalLayer(b, c, 0, seedKey);
  emitPetalLayer(b, c, 1, seedKey);
  emitBulletRing(b, c);
  emitCollar(b, c);
  emitCalyx(b, c);
  const total = b.layer.length;
  const counts = nearHeadCounts(c);
  if (total !== counts.vertices) {
    throw new Error(`near head ${total} verts != config ${counts.vertices}`);
  }
  const tris = b.idx.length / 3;
  if (tris !== counts.tris) {
    throw new Error(`near head ${tris} tris != config ${counts.tris}`);
  }
  return b;
}
