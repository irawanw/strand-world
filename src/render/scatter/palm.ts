/* palm.ts (V1c) - the palm mesh and its frond texture, generated once at boot.
 * Purpose: PLAN V1c says ez-tree has no palm, so this file builds one from
 * primitives in the exact geometry layout the tree renderer already speaks:
 * one merged BufferGeometry with position / normal / uv / aPart / aBark /
 * aHeight / aDepth (the same `mergeParts` the ez-tree variants go through),
 * y = 0 at the root plate.
 *
 * Shape: a curved trunk tube (`rings` x `sides`, ringed bark from the UV, v
 * repeated `ringUv` times so the bark texture reads as ring scars) plus
 * `fronds` leaf cards, each a curved strip of `frondQuads` quads that starts at
 * the crown and droops. The trunk leans by `leanM` metres toward +X in LOCAL
 * space; the instance yaw then points that lean, and `SCATTER_V1.palm.tiltMaxDeg`
 * adds the terrain's downhill tilt, which on a coast is the direction of the sea
 * (PLAN V1c: "leaning toward the sea").
 *
 * Inputs: a `PalmShape` (metres, radians) + a LOD (0 = the mesh, 1 = the cheap
 *   one: fewer rings/sides/fronds, drawn past `lodM` instead of an impostor).
 * Outputs: `buildPalm` -> { mesh, heightM, acrossM, tris }; `frondTexture` ->
 *   one CanvasTexture shared by every palm variant (drawn once, deterministic).
 *
 * Invariants:
 * - Deterministic: every jitter comes from `rngStream(seed, 'scatter.palm.shape',
 *   variant, lod)`, never Math.random, so the same two palms exist on every
 *   machine and in every screenshot (AGENTS "Deterministic").
 * - The geometry is in metres at scale 1 and rooted at y = 0; the record's scale
 *   multiplies it, and `heightM` is what the wind law and the sink read.
 * - The LOD1 mesh is the SAME shape with fewer segments, not a different palm:
 *   the crossfade band must not change the silhouette (the tree path solves this
 *   with a billboard; a palm's silhouette IS its fronds, so a cheap copy of the
 *   same mesh survives the crossfade better than any bake).
 * - Nothing here is per-instance or per-frame.
 *
 * How to change safely: shape numbers only. A palm taller than ~9 m needs the
 * wind law re-checked (uSway scales with `aHeight`, so a taller trunk bends more
 * at the tip) and `SCATTER_V1.palm.sinkFrac` re-checked against the crown. */
import * as THREE from 'three';
import { rngStream } from '../../core/rng';
import { mergeParts } from './mergeParts';

/** One palm shape: everything `buildPalm` needs, in metres / radians. */
export interface PalmShape {
  name: string;
  /** Feeds the shape rng: two shapes with the same numbers but different seeds
   * differ in frond jitter only. */
  seed: number;
  /** Trunk height to the crown, metres, at scale 1. */
  trunkM: number;
  /** Trunk radii at the base and at the crown, metres. */
  baseR: number;
  topR: number;
  /** Horizontal displacement of the crown at the top, metres (toward +X). */
  leanM: number;
  /** Trunk tube segments: rings around the height, sides around the axis. */
  rings: number;
  sides: number;
  /** Bark ring frequency: how many ring bands one trunk UV length carries. */
  ringUv: number;
  fronds: number;
  /** Frond length and widest half-width, metres. */
  frondLen: number;
  frondWide: number;
  /** Quads along one frond strip (PLAN V1c: 6). */
  frondQuads: number;
  /** Extra droop of the frond tip below horizontal, radians. */
  sagRad: number;
  /** Flat trunk colour (linear): the bark texture is grey, this tints it. */
  bark: THREE.Color;
}

/** The two palms of V1c. Sized against the eye height in `coast_palm` (1.7 m):
 * a coconut-type palm is 6-8 m with a 3 m crown. */
export const PALM_SHAPES: readonly PalmShape[] = [
  {
    name: 'palm_a',
    seed: 1101,
    trunkM: 6.4,
    baseR: 0.28,
    topR: 0.2,
    leanM: 1.05,
    rings: 8,
    sides: 6,
    ringUv: 9,
    fronds: 11,
    frondLen: 3.5,
    frondWide: 0.8,
    frondQuads: 6,
    sagRad: 0.5,
    bark: new THREE.Color().setRGB(0.33, 0.305, 0.275, THREE.SRGBColorSpace)
  },
  {
    name: 'palm_b',
    seed: 2902,
    trunkM: 5.1,
    baseR: 0.3,
    topR: 0.23,
    leanM: 1.5,
    rings: 8,
    sides: 6,
    ringUv: 7,
    fronds: 9,
    frondLen: 3.8,
    frondWide: 0.88,
    frondQuads: 6,
    sagRad: 0.66,
    bark: new THREE.Color().setRGB(0.28, 0.26, 0.235, THREE.SRGBColorSpace)
  }
];

/** One indexed geometry from the three vertex streams (trunk and frond share it). */
function makeGeometry(
  position: Float32Array,
  normal: Float32Array,
  uv: Float32Array,
  index: number[]
): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(index);
  return geo;
}

/** LOD1 keeps the silhouette but drops the trunk to 5 rings x 4 sides and every
 * other frond, so a distant palm costs ~35 % of the near one. */
function cheapen(s: PalmShape): PalmShape {
  return {
    ...s,
    rings: Math.max(5, Math.round(s.rings * 0.6)),
    sides: 4,
    fronds: Math.max(6, Math.round(s.fronds * 0.6)),
    frondQuads: 3
  };
}

/** The trunk: a tube whose axis is `x = leanM * t^1.7` (the arch a palm grows:
 * near-vertical at the base, bending hard near the crown) with a slight waist so
 * the ringed bark has something to read on. */
function trunkGeometry(s: PalmShape): THREE.BufferGeometry {
  const rows = s.rings + 1;
  const cols = s.sides + 1; // one duplicated column for the UV seam
  const position = new Float32Array(rows * cols * 3);
  const normal = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  const index: number[] = [];
  for (let r = 0; r < rows; r++) {
    const t = r / s.rings;
    const y = s.trunkM * t;
    const cx = s.leanM * Math.pow(t, 1.7);
    // A palm trunk swells near the base and pinches under the crown.
    const taper = s.baseR + (s.topR - s.baseR) * t;
    const waist = 1 + 0.1 * Math.sin(Math.PI * Math.min(t * 1.15, 1)) - 0.06 * t;
    const rad = taper * waist;
    for (let c = 0; c < cols; c++) {
      const a = (c / s.sides) * Math.PI * 2;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      const i = r * cols + c;
      position[i * 3] = cx + nx * rad;
      position[i * 3 + 1] = y;
      position[i * 3 + 2] = nz * rad;
      // The tube is thin, so the axis tilt barely changes the normal.
      normal[i * 3] = nx;
      normal[i * 3 + 1] = 0;
      normal[i * 3 + 2] = nz;
      uv[i * 2] = c / s.sides;
      uv[i * 2 + 1] = t * s.ringUv;
    }
  }
  for (let r = 0; r < s.rings; r++) {
    for (let c = 0; c < s.sides; c++) {
      const a = r * cols + c;
      const b = a + 1;
      const d = a + cols;
      index.push(a, d, b, b, d, d + 1);
    }
  }
  return makeGeometry(position, normal, uv, index);
}

/** One frond in local space: a strip along +X that sags as `u^2` and tapers to a
 * tip, `quads` quads long, one quad wide (the leaf texture carries the leaflets).
 * Built at the origin; `buildPalm` rotates and lifts it into the crown. */
function frondGeometry(s: PalmShape): THREE.BufferGeometry {
  const rows = s.frondQuads + 1;
  const position = new Float32Array(rows * 2 * 3);
  const normal = new Float32Array(rows * 2 * 3);
  const uv = new Float32Array(rows * 2 * 2);
  const index: number[] = [];
  for (let r = 0; r < rows; r++) {
    const u = r / s.frondQuads;
    const x = s.frondLen * u;
    const y = -s.frondLen * Math.sin(s.sagRad) * u * u;
    const half = s.frondWide * (1 - 0.72 * u * u);
    for (let c = 0; c < 2; c++) {
      const i = r * 2 + c;
      position[i * 3] = x;
      position[i * 3 + 1] = y + (c === 0 ? -half : half) * 0.15;
      position[i * 3 + 2] = c === 0 ? -half : half;
      normal[i * 3] = 0;
      normal[i * 3 + 1] = 1;
      normal[i * 3 + 2] = 0;
      uv[i * 2] = u;
      uv[i * 2 + 1] = c;
    }
  }
  for (let r = 0; r < s.frondQuads; r++) {
    const a = r * 2;
    index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  return makeGeometry(position, normal, uv, index);
}

export interface PalmMesh {
  mesh: THREE.BufferGeometry;
  heightM: number;
  acrossM: number;
  tris: number;
}

/** The whole palm: trunk + the frond ring, merged into the tree layout. */
export function buildPalm(s: PalmShape, lod: 0 | 1): PalmMesh {
  const shape = lod === 0 ? s : cheapen(s);
  const rng = rngStream(s.seed, 'scatter.palm.shape', 0, lod);
  const parts: { geo: THREE.BufferGeometry; part: number }[] = [
    { geo: trunkGeometry(shape), part: 0 }
  ];
  const crownX = shape.leanM;
  const crownY = shape.trunkM;
  for (let f = 0; f < shape.fronds; f++) {
    const geo = frondGeometry(shape);
    const yaw = (f / shape.fronds) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    // The crown is a DOME with an upright green heart, not a flat wheel: the
    // elevation of a frond steps over four levels (8 deg .. 46 deg above
    // horizontal) so seen from the beach some blades point up into the sky and the
    // oldest hang below the trunk's top. A single pitch for every frond drew the
    // emoji palm the review rejected on the first V1c shots.
    const pitch = 0.15 + (f % 4) * 0.22 + (rng() - 0.5) * 0.16;
    const roll = (rng() - 0.5) * 0.25;
    // A crown is not a wheel: the blades differ in length and in how far they
    // hang, so the silhouette breaks up instead of showing one clean rib at every
    // angle. Scaling the strip also scales its sag, which is the second half of
    // the effect - the short blades of a real palm barely reach the horizontal.
    const len = 0.85 + rng() * 0.27;
    geo.scale(len, 0.9 + rng() * 0.3, len);
    const m = new THREE.Matrix4()
      .makeRotationY(yaw)
      .multiply(new THREE.Matrix4().makeRotationZ(pitch))
      .multiply(new THREE.Matrix4().makeRotationX(roll))
      .setPosition(crownX, crownY + (rng() - 0.5) * 0.22, 0);
    geo.applyMatrix4(m);
    geo.computeVertexNormals();
    parts.push({ geo, part: 1 });
  }
  /* The ground mark, same rule as the trees (V1b2): four vertices AT THE ORIGIN
   * with the corner offsets riding in `uv` at +-1. `tree.vert.glsl` builds the
   * ellipse from the instance's own height and `uShadow`, so this quad is the same
   * for every palm and every LOD, and it never grows the bounding box (which would
   * change `acrossM`, the crumb rule's input). */
  const mark = new THREE.BufferGeometry();
  mark.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3));
  mark.setAttribute(
    'uv',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2)
  );
  mark.setIndex([0, 1, 2, 0, 2, 3]);
  parts.push({ geo: mark, part: 2 });
  const mesh = mergeParts(parts, { bark: shape.bark, heightM: shape.trunkM, crownNormals: true });
  const box = mesh.boundingBox!;
  return {
    mesh,
    heightM: shape.trunkM + 0.25,
    acrossM: Math.max(box.max.x - box.min.x, box.max.z - box.min.z),
    tris: (mesh.index?.count ?? 0) / 3
  };
}

/** The frond sprite: one pinnate leaf drawn on a canvas (CC0-free by
 * construction - no third-party asset). `u` runs base to tip, `v` across; the
 * leaflets are drawn as tapered quads off a central rachis, with a dry yellow
 * tint near the base so a crown is not one flat green. */
export function frondTexture(px = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px / 2;
  const g = canvas.getContext('2d')!;
  const rng = rngStream(4711, 'scatter.palm.frond', 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  const w = canvas.width;
  const h = canvas.height;
  const mid = h / 2;
  const leaflets = 34;
  for (let i = 0; i < leaflets; i++) {
    const u0 = 0.02 + (i / leaflets) * 0.96;
    const u1 = Math.min(u0 + 2.1 / leaflets, 0.995);
    // Longest leaflets at a third of the frond, gone at the tip.
    const len = 0.62 * Math.sin(Math.PI * Math.min(0.08 + u0 * 1.05, 1)) ** 0.7;
    const dry = Math.max(0, 1 - u0 * 3.2);
    // Darker and bluer than the first V1c sprite: a sunlit frond seen against a
    // bright sky reads as a lime comb (the aerial `shore_fly`, 11-01), because the
    // texture's own green was already near the renderer's ceiling. The cutout's
    // mip test reads ALPHA, so darkening the colour cannot re-open the hole the
    // comment below documents.
    const r = Math.round(44 + 34 * dry + rng() * 16);
    const gr = Math.round(80 - 14 * dry + rng() * 20);
    const b = Math.round(34 + 8 * dry + rng() * 9);
    g.fillStyle = `rgb(${r},${gr},${b})`;
    /* A BLADE, not a sliver. The mip-aware cut (lib/cutout.glsl) keeps a card only
     * while its mip mean stays above 0.10, and the first version of this sprite
     * measured 0.09 - every crown past ~30 m was discarded whole, so a palm arrived
     * as a pole with a shadow ellipse and nothing else (`shore_fly`, 11-01). The
     * base width below puts the mean near 0.4, so the crown goes solid instead. */
    const baseW = h * (0.05 + 0.02 * rng());
    for (const side of [-1, 1]) {
      g.beginPath();
      g.moveTo(u0 * w, mid - baseW);
      g.lineTo(u0 * w, mid + baseW);
      g.lineTo(u1 * w, mid + side * len * h * 0.94);
      g.closePath();
      g.fill();
    }
  }
  // The rachis: a thin dark spine that also stitches the leaflets' bases.
  g.strokeStyle = 'rgb(38,58,28)';
  g.lineWidth = Math.max(2, px / 64);
  g.beginPath();
  g.moveTo(0, mid);
  g.lineTo(w, mid - h * 0.02);
  g.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
