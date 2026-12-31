/* nearHeadYarrowGeometry.ts - the UNIT template for the near yarrow head
 * (docs/G12_REFERENCE_PASS.md "Yarrow: the build brief"), round 2 = shape fixes.
 * Round 1 baked the cluster; round 2 moves the DOMES apart on fixed azimuths, doubles
 * the floret size, raises the under layer to 0.9 of the dome and leans the rim 18 deg
 * with the drop on the POSITION only. The facing toward the camera is a shader number
 * (floretFace), so it costs no triangles.
 * Purpose: bake ONE plant's cluster - 3 to 6 lumpy domes of countable florets plus
 *   the thin pedicels that fan under them - as ONE InstancedBufferGeometry, so a
 *   plant is one instanced draw of ~700 triangles (the dandelion pompom is 2,530).
 *   The silhouette keeps its petals because the FRAGMENT shader carves them out of
 *   each quad (shaders/forbHeadYarrow.frag.glsl), not because of geometry.
 * Inputs: NEAR_HEAD_YARROW_V1 (counts and proportions; the shaders read the SAME
 *   numbers as uniforms).
 * Outputs: `NearHeadYarrowTemplate` - index + per-vertex aStrap, aCard (u, t) and
 *   aRK (rim, axis distance, height, kind) - packed, because the draw is at ANGLE's
 *   16-vertex-attribute ceiling,
 *   the floret's own frame (aCentre, aNormal) and aMisc (size, rot, dome, shade),
 *   plus `position` = the same unjittered local point, and the live instance block.
 * Coordinate convention: the head's OWN frame, head-radius units - the head's plane
 *   is XY, +Z is the head's axis (up the stem), the origin is the cluster's base.
 *   The shaders map it with headFrame()/makeStem() from shaders/forb/headFrame.glsl,
 *   the very functions the card and the other near heads use, so the hand-over
 *   cannot move the cluster.
 * Determinism: NO RNG. Every "random" number is the same sin/fract hash the shader
 *   uses (lib/hash.glsl), keyed on the dome and floret index, so the template, the
 *   unit test and the render agree exactly. Per-PLANT variety is the shader's job
 *   (it re-hashes on plantKey()), which is also how a plant ends up with 3, 5 or 6
 *   of the baked domes.
 * Invariants: florets x 2 tris + pedicels stays under the dandelion's budget and one
 *   draw; floretDiam is derived so a small dome spans about 6.5 florets; every floret
 *   card's normal is the ELLIPSOID normal of its dome, tilted out and down past
 *   rimFrom, which is what makes the rim hang out with green gaps; the under layer is
 *   under layer is underFrac of the count on underRadiusFrac of the radius - it
 *   plugs the holes but is never a solid ball; index type Uint16.
 * How to change safely: this file, shaders/forbHeadYarrow.vert.glsl and
 *   nearHeadYarrowGeometry.test.ts move together; the petal count and the SDF live
 *   in the fragment shader only. */
import * as THREE from 'three';
import { NEAR_HEAD_YARROW_V1 } from '../../config/forbNearHeadYarrow';
import type { NearHeadYarrowConfig } from '../../config/forbNearHeadYarrow';
import { createNearHeadInstanceBlock, type NearHeadDraw } from './nearHeadInstances';
import { HORIZON_RULE_V1, hzOn } from '../../lod/horizonRule';
import { GOLDEN_ANGLE } from './nearHeadDandelionGeometry';
import { hash1 } from './nearYarrowPetal';

const DEG = Math.PI / 180;

/** what a vertex belongs to, as the shader sees it */
export const KIND_FLORET = 0;
/** a stalk under the cluster: the shader uses `position` as baked, no floret frame */
export const KIND_PEDICEL = 1;
/** the darker under layer of florets - same card, shaded, smaller radius */
export const KIND_UNDER = 2;

export { hash1 };

const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

/** one dome: its radius, where it sits, and how many florets it carries */
export interface YarrowDome {
  index: number;
  /** dome radius, head-radius units */
  rk: number;
  /** the dome's centre in head-radius units */
  cx: number;
  cy: number;
  cz: number;
  /** florets on this dome, top layer */
  n: number;
}

/** The domes (brief point 1): 3 to 6 lumpy caps, the biggest about twice the
 * smallest, at different heights, spread off the axis so green shows between them. */
export function yarrowDomes(c: NearHeadYarrowConfig, count = 5): YarrowDome[] {
  const out: YarrowDome[] = [];
  const area: number[] = [];
  let sum = 0;
  for (let k = 0; k < count; k++) {
    /* the first dome is always the big one, so a plant reads as one dominant cap */
    const rk = k === 0 ? c.domeRKBig : mix(c.domeRKSmall, c.domeRKBig, hash1(k * 3.7));
    const a = rk * rk;
    area.push(a);
    sum += a;
    out.push({ index: k, rk, cx: 0, cy: 0, cz: 0, n: 0 });
  }
  const top = c.florets * (1 - c.underFrac);
  for (const d of out) {
    const k = d.index;
    /* round 2b: FIXED azimuths instead of the golden angle, so the plant is the
     * photo's arrangement - the big dome on the axis on TOP, two smaller ones lower
     * at 225 and 315 deg (lower-left and lower-right in yar_top), then the two extras
     * a 5-dome plant keeps at 45 and 135. They sit domeSpread apart (about 0.8 of a
     * dome diameter) so the silhouette breaks into lobes and stalks show between. */
    const az = k === 0 ? 0 : (225 + 90 * (k - 1)) * DEG;
    const off = k === 0 ? 0 : c.domeSpread * (0.9 + 0.2 * hash1(k * 5.1));
    d.cx = Math.cos(az) * off;
    d.cy = Math.sin(az) * off;
    d.cz = k === 0 ? c.domeLift : -c.domeSink + c.domeLift * 0.4 * hash1(k * 7.3);
    d.n = Math.max(8, Math.round((top * area[k]!) / sum));
  }
  return out;
}

/** One floret card: where it sits, which way it faces, how big and how turned. */
export interface YarrowFloret {
  cx: number;
  cy: number;
  cz: number;
  nx: number;
  ny: number;
  nz: number;
  size: number;
  rot: number;
  dome: number;
  /** the per-floret brightness the shader multiplies in (round 1: 1 top, dark under) */
  shade: number;
  /** 0 at the dome's apex, 1 at its rim: the shader darkens and cools the rim */
  rim: number;
  /** how far the floret is from the CLUSTER axis (0..1): the shader's core shade */
  axis: number;
  kind: number;
}

/** The florets (brief points 2 and 3): golden-angle equal-area on each dome, so the
 * rows hold their density to the rim; past rimFrom a card moves out, drops and leans
 * out and down, which is what makes the rim part and hang. */
export function yarrowFlorets(c: NearHeadYarrowConfig, domes: YarrowDome[]): YarrowFloret[] {
  const out: YarrowFloret[] = [];
  const phiMax = c.phiMaxDeg * DEG;
  for (const d of domes) {
    const under = Math.round(d.n * (c.underFrac / (1 - c.underFrac)));
    for (let pass = 0; pass < 2; pass++) {
      const n = pass === 0 ? d.n : under;
      const rK = pass === 0 ? d.rk : d.rk * c.underRadiusFrac;
      for (let i = 0; i < n; i++) {
        const h = hash1(d.index * 91.7 + i * 13.1 + pass * 5.3);
        const u = (i + 0.5) / n;
        const phi = Math.acos(1 - u * (1 - Math.cos(phiMax)));
        const th = i * GOLDEN_ANGLE;
        const sp = Math.sin(phi);
        const dx = Math.cos(th) * sp;
        const dy = Math.sin(th) * sp;
        const dz = Math.cos(phi);
        const rimF = Math.min(1, Math.max(0, (u - c.rimFrom) / (1 - c.rimFrom)));
        const rim = u > c.rimFrom ? 1 : 0;
        const gap = rim * c.rimGap * (0.6 + 0.8 * h);
        const drop = rim * c.rimDrop * h;
        let nx = dx;
        let ny = dy;
        let nz = dz / c.domeFlat;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
        if (rim) {
          /* round 2: the DROOP rotates the normal toward the outward direction tipped
           * rimDroopDeg below the plane (18 deg, was 28 with a hard-coded -0.55 that
           * left half the rim edge-on), and the DROP stays on the POSITION only - a
           * hanging card that still catches the key light. */
          const dRad = Math.hypot(dx, dy) || 1;
          const dr = c.rimDroopDeg * DEG;
          const k = Math.sin(dr) * rimF;
          nx = mix(nx, (dx / dRad) * Math.cos(dr), k);
          ny = mix(ny, (dy / dRad) * Math.cos(dr), k);
          nz = mix(nz, -Math.sin(dr), k);
        }
        out.push({
          cx: d.cx + dx * (rK + gap),
          cy: d.cy + dy * (rK + gap),
          cz: d.cz + dz * rK * c.domeFlat - drop,
          nx,
          ny,
          nz: nz,
          size: c.floretDiam * (1 + c.sizeJitter * (h - 0.5)),
          rot: h * Math.PI * 2,
          dome: d.index,
          shade: pass === 0 ? 1 : c.underShade,
          rim: rimF,
          axis: Math.min(1, Math.hypot(d.cx + dx * rK, d.cy + dy * rK) / 0.7),
          kind: pass === 0 ? KIND_FLORET : KIND_UNDER
        });
      }
    }
  }
  return out;
}

/** The template: floret quads first, then the pedicel straps, in one geometry. */
export interface NearHeadYarrowTemplate extends NearHeadDraw {
  florets: number;
  pedicels: number;
  triangles: number;
}

/** the arrays one bake pass writes into, plus the running vertex cursor */
/* aRK is ONE vec4 per vertex (rim, axis distance, height, kind) and the draw sits at
 * ANGLE's 16-attribute ceiling, so the stride is 4 and the kind rides inside it.
 * Round 2 wrote these at v*2 into an itemSize-4 attribute: every floret's kind landed
 * on another floret's height, many cards read kind 1 (pedicel) and were painted with
 * the stalk colour - the olive shards on the plate. bakeArkKind() is the test. */
interface VertBake {
  v: number;
  pos: Float32Array;
  nrm: Float32Array;
  centre: Float32Array;
  misc: Float32Array;
  strap: Float32Array;
  card: Float32Array;
  radial: Float32Array;
  idx: number[];
}

/** one floret: a 2-triangle card laid in its own tangent plane on the dome. Kept out
 * of createNearHeadYarrowTemplate so neither function passes the length cap. */
function bakeFloretCard(f: YarrowFloret, fi: number, b: VertBake): void {
  /* the card's own tangent basis; a floret at the apex faces +Z, so fall back to
   * +Y for the first tangent when the normal is nearly +Z */
  let tx = -f.ny;
  let ty = f.nx;
  const tl = Math.hypot(tx, ty);
  if (tl < 1e-4) {
    tx = 1;
    ty = 0;
  } else {
    tx /= tl;
    ty /= tl;
  }
  const bx = f.ny * 0 - f.nz * ty;
  const by = f.nz * tx - f.nx * 0;
  const bz = f.nx * ty - f.ny * tx;
  const bl = Math.hypot(bx, by, bz) || 1;
  const half = f.size * 0.5;
  let v = b.v;
  for (let q = 0; q < 4; q++) {
    const u = q === 0 || q === 3 ? -1 : 1;
    const t = q < 2 ? 0 : 1;
    const e = (u * half * tx + (t - 0.5) * f.size * (bx / bl)) * 1;
    const e2 = (u * half * ty + (t - 0.5) * f.size * (by / bl)) * 1;
    const e3 = (t - 0.5) * f.size * (bz / bl);
    b.radial[v * 4 + 3] = f.kind;
    b.strap[v] = fi;
    b.card[v * 2] = u;
    b.card[v * 2 + 1] = t;
    b.pos[v * 3] = f.cx + e;
    b.pos[v * 3 + 1] = f.cy + e2;
    b.pos[v * 3 + 2] = f.cz + e3;
    b.centre[v * 3] = f.cx;
    b.centre[v * 3 + 1] = f.cy;
    b.centre[v * 3 + 2] = f.cz;
    b.nrm[v * 3] = f.nx;
    b.nrm[v * 3 + 1] = f.ny;
    b.nrm[v * 3 + 2] = f.nz;
    b.misc[v * 4] = f.size;
    b.misc[v * 4 + 1] = f.rot;
    b.misc[v * 4 + 2] = f.dome;
    b.misc[v * 4 + 3] = f.shade;
    b.radial[v * 4] = f.rim;
    b.radial[v * 4 + 1] = f.axis;
    b.radial[v * 4 + 2] = f.cz;
    v++;
  }
  b.idx.push(v - 4, v - 3, v - 2, v - 4, v - 2, v - 1);
  b.v = v;
}

/** one tapered strip between two head-local points: segs+1 pairs of vertices, the
 * width measured across the strip's own plan direction so a ribbon that leans 40 deg
 * still has width. Every strip is KIND_PEDICEL, so the fragment shader paints it with
 * the stalk green and gives it no petal carve - that is what makes the stalks read
 * green between the florets. */
function bakeStrip(
  b: VertBake,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  w0: number,
  w1: number,
  segs: number,
  dome: number
): void {
  /* the side direction, perpendicular to the strip's plan projection */
  let nx = -(by - ay);
  let ny = bx - ax;
  const nl = Math.hypot(nx, ny);
  if (nl < 1e-5) {
    nx = 1;
    ny = 0;
  } else {
    nx /= nl;
    ny /= nl;
  }
  const start = b.v;
  let v = start;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = mix(w0, w1, t) * 0.5;
    for (let sgn = 0; sgn < 2; sgn++) {
      const side = sgn === 0 ? -1 : 1;
      b.radial[v * 4 + 3] = KIND_PEDICEL;
      b.strap[v] = start;
      b.card[v * 2] = side;
      b.card[v * 2 + 1] = t;
      b.pos[v * 3] = mix(ax, bx, t) + nx * side * w;
      b.pos[v * 3 + 1] = mix(ay, by, t) + ny * side * w;
      b.pos[v * 3 + 2] = mix(az, bz, t);
      b.nrm[v * 3 + 2] = 1;
      b.misc[v * 4 + 2] = dome;
      v++;
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = start + i * 2;
    b.idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  b.v = v;
}

/** ONE dome's fork (brief 4, off yar_stem): its stalk starts on the STEM AXIS, well
 * down the stem, and rises to a point stalkUnderFrac x rk below the dome's centre -
 * so the forks spread down the stem instead of radiating from one point under the
 * cluster, which is what made the umbrella. From that point, pedicelsPerDome thin
 * straps fan into the dome's underside and end HIDDEN under its florets. */
function bakeFork(c: NearHeadYarrowConfig, d: YarrowDome, b: VertBake): void {
  const fz = -(c.stalkFootZ + c.stalkFootPerDome * d.index);
  const tx = d.cx * c.stalkRunFrac;
  const ty = d.cy * c.stalkRunFrac;
  const tz = d.cz - c.stalkUnderFrac * d.rk;
  bakeStrip(b, 0, 0, fz, tx, ty, tz, c.stalkWidth, c.stalkWidth * 0.7, c.stalkSegs, d.index);
  for (let j = 0; j < c.pedicelsPerDome; j++) {
    const az = (j / c.pedicelsPerDome) * Math.PI * 2 + d.index;
    bakeStrip(
      b,
      tx,
      ty,
      tz,
      d.cx + Math.cos(az) * d.rk * c.pedicelFanRk,
      d.cy + Math.sin(az) * d.rk * c.pedicelFanRk,
      d.cz - d.rk * c.pedicelFanZ,
      c.underPedicelWidth,
      c.underPedicelWidth * 0.6,
      c.underPedicelSegs,
      d.index
    );
  }
}

export function createNearHeadYarrowTemplate(
  c: NearHeadYarrowConfig = NEAR_HEAD_YARROW_V1
): NearHeadYarrowTemplate {
  const domes = yarrowDomes(c);
  const fl = yarrowFlorets(c, domes);
  const pedN = domes.length * (1 + c.pedicelsPerDome);
  const vFloret = fl.length * 4;
  const vPed =
    domes.length * ((c.stalkSegs + 1) * 2 + c.pedicelsPerDome * (c.underPedicelSegs + 1) * 2);
  const nVert = vFloret + vPed;
  const strap = new Float32Array(nVert);
  /* ANGLE gives a program 16 vertex attributes and this draw lives near the ceiling,
   * so the card's own frame is ONE vec2 and the kind rides inside aRK (round 2's
   * aRadial was the attribute that pushed it over and the program FAILED TO LINK -
   * the link guard caught it on the first plate). */
  const card = new Float32Array(nVert * 2);
  const pos = new Float32Array(nVert * 3);
  const centre = new Float32Array(nVert * 3);
  const nrm = new Float32Array(nVert * 3);
  const misc = new Float32Array(nVert * 4);
  const radial = new Float32Array(nVert * 4);
  const idx: number[] = [];
  const bake: VertBake = { v: 0, pos, nrm, centre, misc, strap, card, radial, idx };
  fl.forEach((f, fi) => bakeFloretCard(f, fi, bake));
  for (const d of domes) bakeFork(c, d, bake);

  const trisFloret = fl.length * 2;
  const trisStalk = domes.length * (c.stalkSegs * 2 + c.pedicelsPerDome * c.underPedicelSegs * 2);

  const bgeo = new THREE.InstancedBufferGeometry();
  bgeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  bgeo.setAttribute('aStrap', new THREE.BufferAttribute(strap, 1));
  bgeo.setAttribute('aCard', new THREE.BufferAttribute(card, 2));
  bgeo.setAttribute('aCentre', new THREE.BufferAttribute(centre, 3));
  bgeo.setAttribute('aNormal', new THREE.BufferAttribute(nrm, 3));
  bgeo.setAttribute('aMisc', new THREE.BufferAttribute(misc, 4));
  bgeo.setAttribute('aRK', new THREE.BufferAttribute(radial, 4));
  bgeo.setIndex(new THREE.BufferAttribute(new Uint16Array(idx), 1));
  const block = createNearHeadInstanceBlock(bgeo, hzOn() ? HORIZON_RULE_V1.flowerHeadCap : 512);
  return {
    ...block,
    florets: fl.length,
    pedicels: pedN,
    triangles: trisFloret + trisStalk
  };
}