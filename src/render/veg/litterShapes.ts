/* litterShapes.ts - the pure geometry of the CP3.3 litter atlas (docs/realism/R3_ground.md
 * CP3.3): 16 cards - 6 twigs, 6 dead leaves, 4 pebbles - that `litterAtlasBake.ts` renders
 * into a 1024² plate.
 * Purpose: keep every NUMBER of a litter card in one testable file with no renderer and no
 * GL in it, so `litterShapes.test.ts` can pin the triangle counts, the sizes and the cell
 * framing without a browser (the repo's rule: geometry math lives where it can be tested).
 * Inputs: nothing but the card index and `core/rng.ts` seeded by (worldSeed-free purpose,
 * index) - no world state, so the atlas is the same on every boot and every plate.
 * Outputs: `BufferGeometry` with a `color` attribute (the bake material is unlit and reads
 * vertex colour: albedo x hash, darker underside) plus the cell/framing math.
 * Invariants:
 * - Determinism: every random draw is `rand(SEED, index, k)`; the same index gives byte-
 *   identical positions forever (shots and the atlas must be reproducible).
 * - Scale is metres and the sizes are the brief's: twig 12-25 cm long at 4-8 mm radius,
 *   leaf 40-70 mm, pebble 30-50 mm.
 * - ONE texel density for the whole plate: the bake camera spans the 4x4 cells, so a card
 *   covers the share of its cell its REAL size buys (850 px/m: a texel is 1.18 mm of
 *   ground). A per-card camera would let a 4 cm pebble bake at 2100 px/m next to a 25 cm
 *   twig at 850 and both would mip wrong at the same distance. The one rule a shape may
 *   not break is `LITTER_CELL_HALF_M` (half a cell = 15 cm): a card that outgrew it loses
 *   its ends in the plate, silently, so `frameExtentM` reports the budget and the test
 *   asserts every card sits inside it.
 * How to change safely: counts and cell size are the atlas layout CP3.4 addresses cells by;
 * changing `LITTER_*` means changing the placement index there too. Add a card at the END of
 * the kind blocks so existing indices keep pointing at the same shape. */
import * as THREE from 'three';

import { hashString, rand } from '../../core/rng';

/** One atlas cell, and the plate: 4x4 cells of 256 px = 1024² (CP3.3). */
export const LITTER_CELL_PX = 256;
export const LITTER_GRID = 4;
export const LITTER_ATLAS_PX = LITTER_CELL_PX * LITTER_GRID;

export const LITTER_TWIGS = 6;
export const LITTER_LEAVES = 6;
export const LITTER_PEBBLES = 4;
export const LITTER_CARDS = LITTER_TWIGS + LITTER_LEAVES + LITTER_PEBBLES;

export type LitterKind = 'twig' | 'leaf' | 'pebble';

/** Half of one cell, in metres. The plate is 4 cells of 30 cm, so it spans 60 cm of ground
 * and every texel is the same 1.18 mm (850 px/m). It is BOTH the bake camera's half-extent
 * and the largest card that fits a cell: CP3.4 sizes a placed card from this number, so it
 * is the plate's only scale contract. */
export const LITTER_CELL_HALF_M = 0.15;

/** Twig tube resolution: 8 rings along, 8 sides round (the brief's "8 sides"). */
export const TUBULAR_SEGMENTS = 8;
export const RADIAL_SIDES = 8;

/** The leaf's curled quad: a 4x4 grid of quads, so 5x5 vertices and 32 triangles. */
export const LEAF_GRID = 4;
/** The curl amplitude in metres (CP3.3: `z = 0.02 * sin`). */
export const LEAF_CURL_M = 0.02;

const SEED = hashString('litterAtlas');

/** Brown family, linear-light, from the brief. Twig body, leaf light/dark end. */
const TWIG_BROWN = new THREE.Color(0.25, 0.18, 0.12);
const LEAF_BROWN_DARK = new THREE.Color(0.42, 0.3, 0.16);
const LEAF_BROWN_LIGHT = new THREE.Color(0.55, 0.42, 0.22);
/** Pebble: the stone family, one step warmer than the boulder scan's grey. */
const PEBBLE_GREY = new THREE.Color(0.34, 0.32, 0.29);

/** Card index -> kind, in the block order the atlas is laid out in. */
export function kindOf(index: number): LitterKind {
  if (index < LITTER_TWIGS) return 'twig';
  if (index < LITTER_TWIGS + LITTER_LEAVES) return 'leaf';
  return 'pebble';
}

/** Card index -> the cell's pixel origin, GL-style (row 0 at the BOTTOM, which is what
 * `renderer.setViewport` and `readRenderTargetPixels` both take). */
export function cellFor(index: number): { x: number; y: number } {
  const col = index % LITTER_GRID;
  const row = Math.floor(index / LITTER_GRID);
  return { x: col * LITTER_CELL_PX, y: row * LITTER_CELL_PX };
}

/** The cell budget of a card: its own half-extent +15 % air, capped at the cell.
 * The bake draws every card through ONE camera at a constant world-per-texel, so a card's
 * share of its cell is its REAL size: a 25 cm twig nearly fills it and a 4 cm pebble sits in
 * the middle at 13 %. That is the point - one density for the whole plate (850 px/m), so a
 * card cannot mip sharper than its neighbour, which per-cell framing did allow. The cap is
 * the invariant the test pins: a shape that outgrew the cell would lose its ends in the
 * plate, silently, and nobody would see it until CP3.4 placed a cut-off twig. */
export function frameExtentM(geo: THREE.BufferGeometry): number {
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const half = Math.max(
    (b.max.x - b.min.x) / 2,
    (b.max.y - b.min.y) / 2,
    (b.max.z - b.min.z) / 2
  );
  return Math.min(LITTER_CELL_HALF_M, half * 1.15);
}

/** Paint one geometry with `base` x a per-vertex hash, darkening the faces that point DOWN
 * (a twig lying on the ground reads darker on its underside even unlit). Written into a
 * `color` attribute because the bake material is one unlit shader for every kind. */
function paint(geo: THREE.BufferGeometry, base: THREE.Color, index: number, underside: boolean): void {
  const n = geo.getAttribute('position').count;
  const hasNormal = geo.getAttribute('normal') !== undefined;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    // One hash per vertex, not per card: a flat card would show no grain at 256 px.
    const k = 0.8 + 0.4 * rand(SEED, index, i, 0);
    let shade = k;
    if (underside && hasNormal) {
      const ny = geo.getAttribute('normal').getY(i);
      shade *= 0.55 + 0.45 * Math.min(1, Math.max(0, ny * 0.5 + 0.5));
    }
    col[i * 3] = base.r * shade;
    col[i * 3 + 1] = base.g * shade;
    col[i * 3 + 2] = base.b * shade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** Concatenate painted geometries into one non-indexed buffer. Deliberately tiny and local:
 * the repo carries no BufferGeometryUtils import, and a stub is the only multi-part card. */
function concat(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const total = flat.reduce((s, g) => s + g.getAttribute('position').count, 0);
  const out = new THREE.BufferGeometry();
  const attr = (name: string) => {
    const a = new Float32Array(total * 3);
    let o = 0;
    for (const g of flat) {
      a.set(g.getAttribute(name).array as Float32Array, o);
      o += g.getAttribute(name).count * 3;
    }
    return new THREE.BufferAttribute(a, 3);
  };
  // position and normal only: `color` is painted onto the merged card afterwards.
  for (const name of ['position', 'normal']) out.setAttribute(name, attr(name));
  for (const g of flat) if (g !== out) g.dispose();
  return out;
}

/** A 3-segment polyline (two hashed bends) through the hashed length, laid FLAT in XZ so
 * the top-down bake camera sees it as it lies on the ground. */
export function twigPoints(index: number): THREE.Vector3[] {
  const len = 0.12 + 0.13 * rand(SEED, index, 1); // 12-25 cm (the brief)
  // +/- 0.6 rad, not a wider swing: two 60-degree bends fold a 12 cm twig into a hook and
  // it stops reading as a stick that fell off a shrub.
  const turn = (rand(SEED, index, 2) - 0.5) * 1.2; // bend 1, radians off the axis
  const turn2 = (rand(SEED, index, 3) - 0.5) * 1.2; // bend 2
  const p: THREE.Vector3[] = [];
  let x = 0;
  let z = 0;
  let dir = (rand(SEED, index, 4) - 0.5) * Math.PI; // the card's heading in the cell
  p.push(new THREE.Vector3(0, 0, 0)); // the run STARTS here: 4 points, 3 segments
  for (let s = 0; s < 3; s++) {
    const seg = len / 3;
    x += Math.cos(dir) * seg;
    z += Math.sin(dir) * seg;
    p.push(new THREE.Vector3(x, 0, z));
    dir += s === 0 ? turn : turn2; // the two hashed bends, at the two inner points
  }
  // Centre the run on the origin so the framing camera stays symmetric.
  const c = new THREE.Vector3();
  for (const v of p) c.add(v);
  c.multiplyScalar(1 / p.length);
  for (const v of p) v.sub(c);
  return p;
}

/** One twig: a tube along that polyline, plus a side stub on two of the six (CP3.3). */
export function twigGeometry(index: number): THREE.BufferGeometry {
  const radius = 0.004 + 0.004 * rand(SEED, index, 5); // 4-8 mm
  const curve = new THREE.CatmullRomCurve3(twigPoints(index), false, 'centripetal', 0.5);
  const body = new THREE.TubeGeometry(curve, TUBULAR_SEGMENTS, radius, RADIAL_SIDES, false);
  const parts = [body];
  if (index % 3 === 1) {
    // A stub leaves the middle of the run at a hashed angle: two of the six twigs have one.
    const stubLen = 0.03 + 0.03 * rand(SEED, index, 6);
    const ang = (rand(SEED, index, 7) - 0.5) * 2.2;
    const at = curve.getPoint(0.5);
    const dirV = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)).multiplyScalar(stubLen);
    const stub = new THREE.TubeGeometry(
      new THREE.LineCurve3(at, at.clone().add(dirV)), 2, radius * 0.8, RADIAL_SIDES, false
    );
    parts.push(stub);
  }
  const geo = concat(parts);
  paint(geo, TWIG_BROWN, index, true);
  return geo;
}

/** One dead leaf: a 4x4 quad curled along its length, uv kept for the leaf alpha map. */
export function leafGeometry(index: number): THREE.BufferGeometry {
  const long = 0.04 + 0.03 * rand(SEED, index, 8); // 40-70 mm
  const wide = long * (0.45 + 0.15 * rand(SEED, index, 9));
  const geo = new THREE.PlaneGeometry(long, wide, LEAF_GRID, LEAF_GRID);
  // Curl about the long axis: `z = 0.02 * sin`, phase and amount hashed per card.
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const phase = 1.6 + 1.8 * rand(SEED, index, 10);
  const amp = LEAF_CURL_M * (0.5 + 0.5 * rand(SEED, index, 11));
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getX(i) + long / 2) / long; // 0 at the stalk end, 1 at the tip
    pos.setZ(i, amp * Math.sin(t * phase * Math.PI));
  }
  geo.rotateX(-Math.PI / 2); // lie flat: the bake camera looks down -Y
  geo.computeVertexNormals();
  // The brown runs dark at the stalk, light at the tip: a dead leaf is never one tone.
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = (pos.getX(i) + long / 2) / long;
    c.copy(LEAF_BROWN_DARK).lerp(LEAF_BROWN_LIGHT, Math.min(1, Math.max(0, t)));
    const k = 0.85 + 0.3 * rand(SEED, index, i, 12);
    col[i * 3] = c.r * k;
    col[i * 3 + 1] = c.g * k;
    col[i * 3 + 2] = c.b * k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** One pebble: a hashed blob 30-50 mm across, flattened to 0.7 so it sits rather than balls.
 * CP3.4 may swap this for `stone_01`'s LOD1 - the bake takes the geometry as a source and
 * the cell framing does not care where it came from. */
export function pebbleGeometry(index: number): THREE.BufferGeometry {
  const target = 0.03 + 0.02 * rand(SEED, index, 15); // 30-50 mm across, the brief
  // PolyhedronGeometry (what Icosahedron builds) is ALREADY non-indexed; calling
  // toNonIndexed() on it copies the buffer and warns on the boot console for nothing.
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    // Lumps are keyed by QUANTISED direction, not vertex index, so the same face of the
    // blob gets the same bump from every triangle that shares it (per-index hashing would
    // split each shared vertex three ways and print a cracked stone).
    const q = Math.round(pos.getX(i) * 8) * 100 + Math.round(pos.getY(i) * 8) * 10 +
      Math.round(pos.getZ(i) * 8);
    const k = 0.82 + 0.36 * rand(SEED, q, 14);
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.7, pos.getZ(i) * k);
  }
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  const span = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z);
  geo.scale(target / span, target / span, target / span); // hit the drawn size exactly
  geo.computeVertexNormals();
  paint(geo, PEBBLE_GREY, index, true);
  return geo;
}

/** The card for one atlas cell. */
export function cardGeometry(index: number): THREE.BufferGeometry {
  const kind = kindOf(index);
  if (kind === 'twig') return twigGeometry(index);
  if (kind === 'leaf') return leafGeometry(index);
  return pebbleGeometry(index);
}

/** How many cards carry a side stub (the test pins the brief's "two of the six"). */
export function stubbedTwigCount(): number {
  let n = 0;
  for (let i = 0; i < LITTER_TWIGS; i++) if (i % 3 === 1) n++;
  return n;
}
