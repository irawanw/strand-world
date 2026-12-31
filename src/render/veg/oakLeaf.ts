/* oakLeaf.ts - the OAK1 LAB's real 3D oak leaves, appended to the lab's own tree (L7).
 * Purpose: within 8 m a flat alpha card stops being a leaf - it has no thickness, no
 *   lobes, no fold, and it never catches a rim light. Refs 6/7 are close photos of a real
 *   English oak leaf: 5-7 ROUNDED lobes with pinched sinuses, a short stalk, a midrib
 *   crease, a tip that curls. This builds that leaf as a small mesh and puts one at each
 *   leaf-CARD position, so the crown keeps the shape ez-tree gave it and only the NEAR
 *   leaves change. LAB ONLY: only `src/lab/tree/main.ts` calls it, on that page's own copy
 *   of the geometry - the game's hero plant and every grove tree keep their cards.
 * Inputs: an `OakLeaf3d` row (config/oakLab.ts) - lobes, width, stalk, fold, curl, jitter,
 *   the twig-end filter and the cap. This file holds no shape constants.
 * Outputs: the geometry grown in place - every per-vertex attribute is carried over, and
 *   the new vertices carry `aPart` = `row.part` (1.4), which is the ONE thing the shader
 *   keys on: 0.5 < aPart < 1.5 keeps them on the leaf path (leaf AO, hue jitter,
 *   translucency, moss-free bark excluded), while `aPart > 1.25` tells the vertex shader
 *   "real geometry - do not apply the stochastic card shrink, do not collapse it edge-on,
 *   do not swap its normal for the dome normal". No game vertex is ever 1.4, so the game's
 *   compiled path is the same pixels.
 * Shape: a polar profile around the midrib - an OBOVATE envelope `sin(pi * t^envelope)`
 *   (widest below the middle, closing to a short point) times
 *   `trough + (1-trough) * (0.5+0.5*cos(2*pi*lobes*t))^lobeRound`, whose rounded maxima are
 *   the lobes and whose sharp minima are the sinuses. Triangulated as a fan from a point on
 *   the midrib, both sides (a leaf is thin and you see its back). The crease is `-fold*|x|`
 *   and the curl `curl*t^2`, both out of the leaf's plane; the stalk is the same polygon
 *   continued below t=0 at a thin width.
 * Placement: each card quad gives a frame (its two longest edges + normal); the leaf is
 *   scaled to the card's height and rotated in that frame by a heading (about the card
 *   normal) and a roll (about the leaf axis), both hashed from the card centre - the same
 *   tree always grows the same leaves (the repo's determinism rule).
 * How to change safely: keep `part` in (1.25, 1.5): at or below 1.25 the leaves get the
 *   card shrink and the dome normal (flat again), at or above 1.5 they become the ground
 *   mark. Keep `depthMin` above ~0.4 - the shell IS where the twigs are, and taking every
 *   card multiplies the vertex load with leaves nobody sees through the shell. After any
 *   change read `__LAB.info().leaf3d` (leaves, triangles) and the GPU ms from
 *   `bench/remote/lab_probe.mjs`; the cross-fade band lives in the row the shader reads. */
import * as THREE from 'three';
import type { OakLeaf3d } from '../../config/oakLab';
import type { LeafInstance } from './tree/leaves';

/** Deterministic 0..1 from a card centre (the same hash family the shaders use). */
export function hash12(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Half-width of the blade at t along the midrib (t < 0 is the stalk), in leaf lengths. */
export function halfWidth(t: number, o: OakLeaf3d): number {
  if (t <= 0) return o.widthRatio * 0.05;
  const envelope = Math.sin(Math.PI * Math.pow(Math.min(t, 1), o.envelope));
  if (o.outline === 'needle') return o.widthRatio * Math.pow(envelope, 0.4) * 0.5;
  const lobe = Math.pow(0.5 + 0.5 * Math.cos(Math.PI * 2 * o.lobes * t), o.lobeRound);
  const wave = o.outline === 'ovate' ? 1 : o.trough + (1 - o.trough) * lobe;
  return o.widthRatio * envelope * wave * 0.5;
}

/** One leaf in its own space (midrib along +Y from 0 at the base to `length`, face in XY,
 * crease and curl pushing into +Z), as flat non-indexed triangles with normals. */
export function leafTemplate(o: OakLeaf3d): { pos: number[]; nrm: number[]; uv: number[] } {
  const n = Math.max(2, Math.round(o.samples));
  const L = o.length;
  /* OAK3-5d: a lobe sampled at ONLY its max and min is a triangle - the saw the review
   * measured. Sample per LOBE with an even k: n = lobes*k puts a sample exactly on every
   * maximum (i = j*k) and minimum (i = j*k + k/2), with k/2-1 points between them, so a
   * lobe is a round arc and the sinus a pinch. A smooth tier uses lobes = 0. */
  const right: Array<[number, number]> = [];
  const left: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const w = halfWidth(t, o) * L;
    right.push([w, t * L]);
    left.push([-w, t * L]);
  }
  const stalk = o.stalk * L;
  const zAt = (x: number, y: number): number => {
    const t = Math.min(1, Math.max(0, y / L));
    const relief = (o.veinRelief ?? 0) * L
      * Math.sin(Math.PI * 2 * 5 * t) // side veins split the blade into five bands
      * Math.cos((Math.PI * x) / Math.max(1e-4, halfWidth(t, o) * L)); // symmetric about the midrib
    /* OAK3-5f: fold the blade by its position ACROSS the leaf (|x| / halfWidth), scaled by
     * the SMOOTH envelope, not by raw |x|. Raw |x| oscillates with the lobes, so the crease
     * depth jumped at every sinus and its averaged normals printed the pale zigzag stripe. */
    const w = Math.max(1e-4, halfWidth(t, o) * L);
    const smoothW = o.widthRatio * Math.sin(Math.PI * Math.pow(t, o.envelope)) * 0.5 * L;
    return -o.fold * (Math.abs(x) / w) * smoothW + o.curl * L * t * t + relief;
  };

  /* A MIDRIB STRIP, not a fan from one centre point (OAK3-5d): the fan pinched every
   * normal and all the vein relief into a star at its pivot. Paired left/right points
   * along the midrib give the crease its own edge and an even normal field. */
  const verts: Array<[number, number, number]> = [];
  const seen = new Map<string, number>();
  const add = (x: number, y: number): number => {
    const k = `${x.toFixed(5)}|${y.toFixed(5)}`;
    const hit = seen.get(k);
    if (hit !== undefined) return hit;
    verts.push([x, y, zAt(x, y)]);
    seen.set(k, verts.length - 1);
    return verts.length - 1;
  };
  const faces: Array<[number, number, number]> = [];
  let pr = -1, pl = -1;
  for (let i = 0; i <= n; i++) {
    const ri = add(right[i]![0], right[i]![1]);
    const li = add(left[i]![0], left[i]![1]);
    if (pr >= 0) { faces.push([pl, pr, ri]); faces.push([pl, ri, li]); }
    pr = ri; pl = li;
  }
  if (stalk > 0) {
    // OAK3-N10: stitch to the BASE, not `pl`/`pr` (left at the TIP by the loop) - the old
    // code drew a giant triangle from the tip to y=-stalk, the line past the winter blade.
    const bR = add(right[0]![0], right[0]![1]), bL = add(left[0]![0], left[0]![1]);
    const sr = add(o.widthRatio * 0.025 * L, -stalk), sl = add(-o.widthRatio * 0.025 * L, -stalk);
    faces.push([bR, bL, sl]); faces.push([bR, sl, sr]);
  }
  const nrm: Array<[number, number, number]> = verts.map(() => [0, 0, 0]);
  for (const [a, b, c] of faces) {
    const va = verts[a]!, vb = verts[b]!, vc = verts[c]!;
    const ux = vb[0] - va[0], uy = vb[1] - va[1], uz = vb[2] - va[2];
    const wx = vc[0] - va[0], wy = vc[1] - va[1], wz = vc[2] - va[2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const i of [a, b, c]) { nrm[i]![0] += nx; nrm[i]![1] += ny; nrm[i]![2] += nz; }
  }
  const pos: number[] = [], nOut: number[] = [], uvs: number[] = [];
  // uv.v runs 0 at the stalk to 1 at the tip, uv.u 0 at one margin to 1 at the other,
  // measured against the blade's OWN half-width at that height - so the baked texture's
  // midrib lands on the midrib and its margin lands on the edge, on every leaf, whatever
  // the silhouette does. (The card's uv is sprite space; a real leaf has its own.)
  const push = (i: number, s: number): void => {
    const v = verts[i]!, nm = nrm[i]!;
    const len = Math.hypot(nm[0], nm[1], nm[2]) || 1;
    const t = Math.min(1, Math.max(0, v[1] / L));
    const w = Math.max(1e-5, halfWidth(t, o) * L);
    pos.push(v[0], v[1], v[2]);
    nOut.push((nm[0] / len) * s, (nm[1] / len) * s, (nm[2] / len) * s);
    uvs.push(Math.min(1, Math.max(0, 0.5 + 0.5 * v[0] / w)), t);
  };
  for (const [a, b, c] of faces) {
    // E3: the shipped row emits both faces (FrontSide material). The lab sets singleFace
    // and draws with DoubleSide - tree.frag.glsl flips the normal on gl_FrontFacing, so the
    // mirrored copy was paying twice in build ms, heap and stored tris for the same pixels.
    for (const i of [a, b, c]) push(i, 1);
    if (!o.singleFace) for (const i of [b, a, c]) push(i, -1);
  }
  return { pos, nrm: nOut, uv: uvs };
}

interface Card {
  c: THREE.Vector3; h: number; u: THREE.Vector3; v: THREE.Vector3; n: THREE.Vector3;
  src: number;
  /** The quad's OWN vertex indices (3 from the first triangle, the 4th from its sibling).
   * A card that received real leaves has them stamped on these vertices - see `markReplaced`. */
  verts: number[]
  /** OAK3-5b: SCTubes leaves arrive as anchors, not cards. `sizeM` overrides the card-height
   * scale, `light` overrides the source vertex's crown depth with the growth shade grid. */
  sizeM?: number;
  light?: number;
}

/** Every leaf card (aPart == 1) in the merged tree mesh, deduplicated: ez-tree writes a
 * card as an indexed quad, so two triangles describe one leaf. */
/** The row for one LOD tier: the same outline family, fewer outline samples (OAK1-L10a). */
export function tierRow(o: OakLeaf3d, tier: number): OakLeaf3d {
  const samples = tier === 1 ? o.midSamples : tier === 2 ? o.farSamples
    : tier === 3 ? (o.macroSamples ?? o.samples) : o.samples;
  // The relief lives ONLY in the macro tier: a 20 cm leaf shows the veins, a 20 m
  // leaf pays for none of them. Tiers too coarse for >= 4 samples/lobe DROP the lobes
  // (lobes 0 = smooth envelope) rather than drawing a saw (OAK3-5d).
  return {
    ...o, samples,
    // OAK3-5f: the mid tier keeps 3 broad lobes (48 samples = 16/lobe), only the far
    // tier is lobeless. 5d dropped mid/far lobes to hide the saw; the shape is fixed now.
    // USER 11-17: "lod 1 use rounded leaf" - the mid tier is the smooth (lobeless) envelope.
    lobes: tier === 1 || tier === 2 ? 0 : o.lobes,
    trough: tier === 0 ? (o.nearTrough ?? o.trough) : o.trough,
    veinRelief: tier === 3 ? o.veinRelief : undefined,
  };
}

type LeafAttrs = Map<string, { arr: Float32Array; item: number; src: THREE.BufferAttribute }>;
interface LeafBuffers { attrs: LeafAttrs; old: number; oldIdx: number; index: THREE.BufferAttribute | null }

/** Both callers (card-based and anchor-based) grow the SAME buffers in place: one copy of
 * every existing attribute plus room for the new leaf vertices. The discriminator rides an
 * existing attribute (aRank), never a new one - the instancer copies a fixed list. */
function leafBuffers(geo: THREE.BufferGeometry, extra: number): LeafBuffers {
  const old = geo.getAttribute('position').count;
  const total = old + extra;
  const index = geo.getIndex();
  const attrs: LeafAttrs = new Map();
  for (const [name, raw] of Object.entries(geo.attributes)) {
    const attr = raw as THREE.BufferAttribute; // the hero tree uses plain attributes only
    if (!attr.isBufferAttribute) continue;
    const item = attr.itemSize;
    const arr = new Float32Array(total * item);
    arr.set((attr.array as Float32Array).subarray(0, old * item));
    attrs.set(name, { arr, item, src: attr });
  }
  return { attrs, old, oldIdx: index ? index.count : 0, index };
}

/** Swap the grown buffers onto the geometry; the new vertices are appended to the old index
 * (non-indexed input becomes a sequential index). */
function commitLeafBuffers(geo: THREE.BufferGeometry, b: LeafBuffers, vp: number): void {
  for (const [name, a] of b.attrs) geo.setAttribute(name, new THREE.BufferAttribute(a.arr, a.item));
  const ni = new Uint32Array(b.oldIdx + vp - b.old);
  if (b.index) for (let i = 0; i < b.oldIdx; i++) ni[i] = b.index.getX(i)!;
  else for (let i = 0; i < b.old; i++) ni[i] = i;
  for (let i = b.old; i < vp; i++) ni[b.oldIdx + (i - b.old)] = i;
  geo.setIndex(new THREE.BufferAttribute(ni, 1));
}

function readCards(geo: THREE.BufferGeometry, o: OakLeaf3d): Card[] {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const part = geo.getAttribute('aPart') as THREE.BufferAttribute;
  const depth = geo.getAttribute('aDepth') as THREE.BufferAttribute | undefined;
  const index = geo.getIndex();
  const cards: Card[] = [];
  const byKey = new Map<string, Card>();
  const tri = index ? index.count : pos.count;
  const at = (i: number): number => (index ? index.getX(i)! : i);
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  for (let t = 0; t < tri; t += 3) {
    const i0 = at(t), i1 = at(t + 1), i2 = at(t + 2);
    if (Math.round(part.getX(i0)!) !== 1) continue;
    if (depth && (depth.getX(i0) ?? 0) < o.depthMin) continue; // twig ends / crown shell only
    p0.fromBufferAttribute(pos, i0); p1.fromBufferAttribute(pos, i1); p2.fromBufferAttribute(pos, i2);
    // One card is TWO triangles, so dedupe by what they share: the quad's DIAGONAL is the
    // longest edge of both halves, and its pair of vertex indices identifies the card
    // exactly. (Centroid proximity was the first attempt and it splits a quad whose two
    // triangle centroids land in different buckets.)
    const d01 = p0.distanceTo(p1), d02 = p0.distanceTo(p2), d12 = p1.distanceTo(p2);
    // One card is TWO triangles, so dedupe by what they share: the quad's DIAGONAL is the
    // longest edge of both halves, its vertex pair identifies the card exactly, and its
    // MIDPOINT is the card's centre (a triangle centroid sits a third of the way off it,
    // which would bias every leaf toward one corner of the card it replaces).
    const diag: [number, number, THREE.Vector3, THREE.Vector3] =
      d02 >= d01 && d02 >= d12 ? [i0, i2, p0, p2] : d12 >= d01 ? [i1, i2, p1, p2] : [i0, i1, p0, p1];
    const key = `${Math.min(diag[0], diag[1])}:${Math.max(diag[0], diag[1])}`;
    const hit = byKey.get(key);
    if (hit) {
      // The sibling triangle of a card already read: its vertex that is not on the shared
      // diagonal is the quad's fourth corner, and the card needs all four to be marked.
      for (const i of [i0, i1, i2]) if (i !== diag[0] && i !== diag[1] && !hit.verts.includes(i)) hit.verts.push(i);
      continue;
    }
    const c = new THREE.Vector3().addVectors(diag[2], diag[3]).multiplyScalar(0.5);
    // The card's frame, from its two SIDE edges - the longest edge is the diagonal, and a
    // leaf built along that would sit 45 deg across its card.
    const side = [p1.clone().sub(p0), p2.clone().sub(p0), p2.clone().sub(p1)]
      .sort((x, y) => y.length() - x.length()).slice(1);
    const v = side[0]!.clone().normalize();                      // the leaf's long axis
    const u = side[1]!.clone().addScaledVector(v, -side[1]!.dot(v)).normalize();
    const n = new THREE.Vector3().crossVectors(u, v).normalize();
    const h = v.length() * side[0]!.length();
    if (h <= 1e-4 || !Number.isFinite(n.x)) continue;
    const card: Card = { c, h, u, v, n, src: i0, verts: [i0, i1, i2] };
    byKey.set(key, card);
    cards.push(card);
  }
  return cards;
}

/** One leaf of the spray, written at `vp`: the template rotated into the card's frame by
 * this card's own hashed heading and roll, pushed to `off` inside the card's quad. Returns
 * nothing - it writes the grown buffers in place. */
function stampLeaf(
  attrs: Map<string, { arr: Float32Array; item: number; src: THREE.BufferAttribute }>,
  tmpl: { pos: number[]; nrm: number[]; uv: number[] }, card: Card, o: OakLeaf3d,
  h1: number, h2: number, h3: number, vp: number, rank: number
): void {
  const size = (card.sizeM ?? o.leafM * o.size) * (1 + o.sizeJitter * (h3 - 0.5) * 2);
  const ch = Math.cos(o.heading * (h1 - 0.5) * 2), sh = Math.sin(o.heading * (h1 - 0.5) * 2);
  const u = card.u.clone().multiplyScalar(ch).addScaledVector(card.v, sh);
  const v = card.v.clone().multiplyScalar(ch).addScaledVector(card.u, -sh);
  const w = new THREE.Vector3().crossVectors(u, v).normalize();
  const cr = Math.cos(o.roll * (h2 - 0.5) * 2), sr = Math.sin(o.roll * (h2 - 0.5) * 2);
  const axis = v.clone().multiplyScalar(cr).addScaledVector(w, sr).normalize();
  const face = w.clone().multiplyScalar(cr).addScaledVector(v, -sr).normalize();
  // The spray: this card's own quad, scaled by `spread`, so a cluster of leaves stands
  // where a cluster card stood instead of one leaf at its centre.
  const off = new THREE.Vector3(
    (h1 - 0.5) * card.h * o.spread, (h2 - 0.5) * card.h * o.spread,
    (h3 - 0.5) * card.h * o.spread * 0.5
  ).applyMatrix3(new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(u, v, w)));
  let at = vp; // the vertex being written: one per triangle corner of the template
  const put = (name: string, ...vals: number[]): void => {
    const a = attrs.get(name); if (!a) return;
    for (let k = 0; k < vals.length; k++) a.arr[at * a.item + k] = vals[k]!;
  };
  for (let k = 0; k < tmpl.pos.length / 3; k++) {
    at = vp + k;
    const lx = tmpl.pos[k * 3]! * size, ly = tmpl.pos[k * 3 + 1]! * size, lz = tmpl.pos[k * 3 + 2]! * size;
    put('position', card.c.x + off.x + lx * u.x + ly * axis.x + lz * face.x,
      card.c.y + off.y + lx * u.y + ly * axis.y + lz * face.y,
      card.c.z + off.z + lx * u.z + ly * axis.z + lz * face.z);
    const tx = tmpl.nrm[k * 3]!, ty = tmpl.nrm[k * 3 + 1]!, tz = tmpl.nrm[k * 3 + 2]!;
    put('normal', tx * u.x + ty * axis.x + tz * face.x,
      tx * u.y + ty * axis.y + tz * face.y, tx * u.z + ty * axis.z + tz * face.z);
    put('uv', tmpl.uv[k * 2]!, tmpl.uv[k * 2 + 1]!);
    // The card's own shading terms (aPart 1 = the leaf path, AO, hue jitter, translucency)
    // plus the ONE extra fact: `aRank` is the stochastic leaf rank, always in [0,1] for a
    // card, so -0.5 here means "real 3D geometry" to the vertex shader. It rides an
    // attribute the program already declares, so it survives the instancer's attribute list
    // - a NEW attribute does not (tried first: it reached the GPU as 0).
    put('aPart', o.part);
    put('aRank', rank);
    put('aLeafC', card.c.x, card.c.y, card.c.z);
    for (const name of ['aDepth', 'aHeight', 'aBark', 'aParams', 'aCuts'] as const) {
      const a = attrs.get(name); if (!a) continue;
      for (let q = 0; q < a.item; q++) a.arr[at * a.item + q] = (a.src.array as Float32Array)[card.src * a.item + q]!;
    }
    // The SOTM leaf's crown depth IS the shade the growth grid measured at its anchor:
    // the dark interior is in the model, not in a luma knob (OAK3-5c).
    if (card.light !== undefined) put('aDepth', card.light);
  }
}

export interface Leaf3dReport {
  leaves: number; tris: number; verts: number;
  /** Leaf cards the crown has at all, and the median card height in metres: the two
   * numbers that say whether the spray size and the cap are the right order. */
  cards: number; cardH: number;
}

/** Grow the geometry in place: a spray of leaves per sampled leaf card. Every existing
 * per-vertex attribute is copied for the new vertices from that card's own source vertex,
 * so a leaf sits at the crown depth (AO), rank, height and bark tint of its card. */
export function appendOakLeaves(geo: THREE.BufferGeometry, o: OakLeaf3d): Leaf3dReport {
  const cards = readCards(geo, o);
  const cardH = cards.length ? cards.map((c) => c.h).sort((a, b) => a - b)[Math.floor(cards.length / 2)] ?? 0 : 0;
  if (!cards.length) return { leaves: 0, tris: 0, verts: 0, cards: 0, cardH: 0 };
  // OAK1-L10a: THREE tiers of the same leaf, all at the same place on the card. Which one
  // survives is decided in the vertex shader by camera distance, dithered per leaf, so a leaf
  // never pops when it crosses a band - and no card is left drawn, so nothing is a picture.
  const tmpls = [0, 1, 2, 3].map((t) => leafTemplate(tierRow(o, t))); // OAK3-5c: +macro tier
  const per = tmpls.reduce((n, t) => n + t.pos.length / 3, 0);
  const tris = tmpls.reduce((n, t) => n + t.pos.length / 9, 0);
  // Even stride, not a prefix: a cap that keeps the FIRST cards puts every near leaf on
  // the first branches ez-tree wrote and leaves the rest of the crown on cards.
  const stride = Math.max(1, Math.ceil(cards.length / Math.max(1, Math.floor(o.maxLeaves / Math.max(1, o.cluster)))));
  const kept = cards.filter((_, i) => i % stride === 0);
  const b = leafBuffers(geo, kept.length * o.cluster * per);
  const { attrs, old } = b;

  // A card that grew real leaves is MARKED, not left alone: the fragment fades that card out
  // exactly as its leaves fade in, and every OTHER card keeps drawing. Without the mark the
  // whole crown dissolves inside the band and only the few replaced cards survive it - the
  // crown thinned to bare twigs. The mark rides `aBark.x`, which the leaf path multiplies by
  // (1 - vLeaf) and so never reads on a card (vLeaf is exactly 1 there); a new attribute
  // would not survive the instancer, and aRank is taken by the leaf rank.
  const bark = attrs.get('aBark');
  if (bark) for (const card of kept) for (const i of card.verts) bark.arr[i * bark.item] = 1;

  let vp = old;
  for (const card of kept) {
    for (let k0 = 0; k0 < o.cluster; k0++) {
      const h = [
        hash12(card.c.x * 13.7 + k0 * 3.1, card.c.z * 7.9 + card.c.y),
        hash12(card.c.z * 11.3 + k0, card.c.x * 5.7 + card.c.y * 2.3),
        hash12(card.c.y * 17.3 + k0 * 2.7, card.c.x * 9.1 - card.c.z * 3.3)
      ];
      let at = 0;
      for (let t = 0; t < tmpls.length; t++) {
        const one = tmpls[t]!.pos.length / 3;
        stampLeaf(attrs, tmpls[t]!, card, o, h[0]!, h[1]!, h[2]!, vp + at, o.rankFlag - t);
        at += one;
      }
      vp += per;
    }
  }

  commitLeafBuffers(geo, b, vp);
  const leaves = kept.length * o.cluster;
  return { leaves, tris: leaves * tris, verts: vp - old, cards: cards.length, cardH };
}

/** OAK3-5b: the SOTM tree has no leaf CARDS, so placeLeaves() supplies the anchors. The same
 * three near/mid/far templates and the same stamp are used - this is NOT a new leaf shape - and
 * they are appended to the SC bark geometry so one draw call and tierIndex() cover both. */
export interface OakLeafStampReport {
  leaves: number; tris: number; verts: number;
}

export function appendOakLeavesFromInstances(geo: THREE.BufferGeometry, items: readonly LeafInstance[], o: OakLeaf3d, tiers: readonly number[] = [0, 1, 2, 3]): OakLeafStampReport {
  if (items.length === 0) return { leaves: 0, tris: 0, verts: 0 };
  const tmpls = tiers.map((t) => leafTemplate(tierRow(o, t)));
  const per = tmpls.reduce((n, t) => n + t.pos.length / 3, 0);
  const b = leafBuffers(geo, items.length * per);
  const { attrs, old } = b;
  let vp = old;
  for (const it of items) {
    const card: Card = {
      c: new THREE.Vector3(it.p[0], it.p[1], it.p[2]),
      u: new THREE.Vector3(it.u[0], it.u[1], it.u[2]),
      v: new THREE.Vector3(it.axis[0], it.axis[1], it.axis[2]),
      n: new THREE.Vector3(it.face[0], it.face[1], it.face[2]),
      // The spray footprint is a PLACEMENT decision, not a new blade shape: a twig tip's
      // leaves must cover a patch of crown, not stack on one point leaving sky between tips.
      h: it.size * 3, src: 0, verts: [], sizeM: it.size, light: it.light,
    };
    const h = [
      hash12(it.p[0] * 13.7 + it.p[1], it.p[2] * 7.9 + it.p[1]),
      hash12(it.p[2] * 11.3 + it.p[0], it.p[1] * 5.7 + it.p[0]),
      hash12(it.p[1] * 17.3 + it.p[2], it.p[0] * 9.1 - it.p[2] * 3.3)
    ];
    let at = 0;
    for (let t = 0; t < tmpls.length; t++) {
      stampLeaf(attrs, tmpls[t]!, card, o, h[0]!, h[1]!, h[2]!, vp + at, o.rankFlag - tiers[t]!);
      at += tmpls[t]!.pos.length / 3;
    }
    vp += per;
  }
  commitLeafBuffers(geo, b, vp);
  return { leaves: items.length, tris: (items.length * per) / 3, verts: vp - old };
}

/** OAK3-5d: the MACRO tier is a SEPARATE small geometry, built for the few dozen leaves
 * within 0.75 m of the camera, not for all 55k leaves. One dummy vertex carries the hero
 * program's per-vertex defaults; the stamp appends only tier 3 leaves after it. */
export function buildOakMacroGeometry(items: readonly LeafInstance[], o: OakLeaf3d, host: THREE.BufferGeometry): { geo: THREE.BufferGeometry; report: OakLeafStampReport } {
  const g = new THREE.BufferGeometry();
  for (const [name, raw] of Object.entries(host.attributes)) {
    const attr = raw as THREE.BufferAttribute;
    if (!attr.isBufferAttribute) continue;
    const arr = new Float32Array(attr.itemSize);
    arr.set((attr.array as Float32Array).subarray(0, attr.itemSize));
    g.setAttribute(name, new THREE.BufferAttribute(arr, attr.itemSize));
  }
  return { geo: g, report: appendOakLeavesFromInstances(g, items, o, [3]) };
}
