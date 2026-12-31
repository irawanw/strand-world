/* scBarkAtlas.ts - the layout half of the SC tree's OWN bark atlas (OAK2-SC2b).

Why: L4/L10pub tiled one 1 k scan JPEG over the tree, and the planner rejected it twice - the same
squiggle every ~0.6 m, a tick band at every tile seam, closed rings where the tile wrapped a thin
limb, and one moss chevron repeating down the lit side. So the space-colonize oak gets a bark atlas
baked ONCE FOR THIS TREE: every chain of tubes gets its own rectangle, and nothing tiles at all.

Layout: a chain is a maximal run of nodes that leaves a junction (or the root) and ends at the next
junction or tip - the same run the mesh builds a tube along. A rectangle is
`round(2*PI*rMax*pxPerM)` wide (the real circumference) by `round(len*pxPerM)` tall (the real arc
length up it), so texel density is CONSTANT in metres across the whole tree: the trunk and a 3 cm
limb get the same furrow width in millimetres, which tiling could never promise.

Thin chains (`plainRadiusFrac` of the trunk radius - 2 cm on the shipped row) do not get a rectangle
at all: ref10/ref11 show twigs as smooth grey-brown, and 1100+ of them would eat the atlas for
nothing. They all share one small plain strip.

SC-P: the only size-driven number here is `pxPerM`, which config/oakBark.ts derives from the fixed
pixel budget and heightM - a 20 m veteran gets a coarser atlas, not a bigger texture.

How to change safely: keep the walk identical to render/veg/scTubes.ts's chain notion, or the mesh's
uv and the bake disagree about which rectangle a node lives in. Packing is a shelf pack by height; if
something no longer fits it becomes plain and `overflow` says so - never let it write outside the
atlas. */
import type { OakBarkSc } from '../../config/oakBark';
import type { OakSC } from '../../config/oakSC';
import type { SCResult } from './spaceColonize';

/** One chain's rectangle, in ATLAS PIXELS. */
export interface SCBarkChain {
  /** first node of the chain */
  node0: number;
  /** nodes in the chain, in order (chain[0], its unique child, ...) */
  count: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** arc length in metres from node0 to the last node */
  len: number;
  /** SC2b-fix: the arc length of the chain HEAD measured from the tree's root, so `s` runs
   * continuously through a fork instead of restarting at 0 in every rectangle. */
  arc0: number;
  /** widest radius on the chain, metres */
  rMax: number;
}

export interface SCBarkAtlas {
  w: number;
  h: number;
  pxPerM: number;
  /** patterned bark surface, m^2 */
  areaM2: number;
  patterned: number;
  plainChains: number;
  /** chains that did not fit and fell back to the plain strip */
  overflow: number;
  /** the shared plain rectangle */
  plain: SCBarkChain;
  chains: SCBarkChain[];
  /** per node, 6 floats: rect x, y, w, h in ATLAS UV (0..1), arc from the chain start, chain length */
  nodeUv: Float32Array;
}

/** Child counts, and the unique child of each node (-1 when it has none or several). Both are built
 * once per tree; the chain walks below are O(nodes), not O(nodes^2). */
export function childMaps(res: { count: number; parent: Int32Array }): {
  kids: Int32Array;
  only: Int32Array;
} {
  const kids = new Int32Array(res.count),
    only = new Int32Array(res.count).fill(-1);
  for (let i = 1; i < res.count; i++) {
    const p = res.parent[i]!;
    kids[p] = kids[p]! + 1;
    only[p] = kids[p] === 1 ? i : -1;
  }
  return { kids, only };
}

/** The chain the node STARTS: the root, or a node whose parent is a junction (or has no parent). */
function chainHead(kids: Int32Array, parent: Int32Array, i: number): boolean {
  if (i === 0) return true;
  const p = parent[i]!;
  return p < 0 || kids[p]! !== 1;
}

/** Walk every chain and give the fat ones a rectangle. */
/** Every chain of the tree, with a rectangle or the plain-strip fallback. */
function pack(
  res: SCResult,
  o: OakSC,
  bark: OakBarkSc,
): {
  chains: SCBarkChain[];
  plain: SCBarkChain;
  plainChains: number;
  overflow: number;
  areaM2: number;
  usedH: number;
} {
  const n = res.count;
  const { kids, only } = childMaps(res);
  const plainR = bark.plainRadiusFrac * o.trunkRadiusM;
  /* Arc from the ROOT for every node: a parent always has a lower index, so one pass does it. This
   * is what makes the bark's `s` continuous across a fork (SC2b-fix: restarting at 0 in every
   * rectangle made each chain its own separate piece of bark). */
  const arcRoot = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    const p = res.parent[i]!;
    arcRoot[i] = arcRoot[p]! + Math.hypot(res.pos[i * 3]! - res.pos[p * 3]!, res.pos[i * 3 + 1]! - res.pos[p * 3 + 1]!, res.pos[i * 3 + 2]! - res.pos[p * 3 + 2]!);
  }
  const chains: SCBarkChain[] = [];
  let plainChains = 0,
    areaM2 = 0;
  for (let i = 0; i < n; i++) {
    if (!chainHead(kids, res.parent, i)) continue;
    let cur = i,
      len = 0,
      rMax = 0,
      count = 1;
    for (;;) {
      rMax = Math.max(rMax, res.radius[cur]!);
      const c = only[cur]!;
      if (c < 0) break;
      len += Math.hypot(res.pos[c * 3]! - res.pos[cur * 3]!, res.pos[c * 3 + 1]! - res.pos[cur * 3 + 1]!, res.pos[c * 3 + 2]! - res.pos[cur * 3 + 2]!);
      cur = c;
      count++;
      if (kids[cur]! !== 1) break; // a junction ends the chain, and belongs to the next one
    }
    // A one-node chain has no surface: its ring is covered by the cone joins of its neighbours, and a
    // rectangle of zero length hands the mesh arc/0 = NaN uv, which the rasteriser draws as a FLAT
    // BAND - that is the pale ladder across the trunk in the first sc2q trunkUp plate. Plain, like a
    // thin twig, is the honest answer for a node with no length.
    if (rMax < plainR || len <= 0) {
      plainChains++;
      continue;
    }
    const w = Math.max(8, Math.min(bark.atlasMaxPx >> 1, Math.round(2 * Math.PI * rMax * bark.pxPerM)));
    const h = Math.max(8, Math.round(len * bark.pxPerM));
    chains.push({ node0: i, count, x: 0, y: 0, w, h, len, rMax, arc0: arcRoot[i]! });
    areaM2 += 2 * Math.PI * rMax * len;
  }
  const plain: SCBarkChain = {
    node0: -1,
    count: 0,
    x: 0,
    y: 0,
    w: bark.plainStripPx,
    h: bark.plainStripPx,
    len: 1,
    rMax: plainR,
    arc0: 0,
  };
  const packed = shelfPack(chains, plain, bark);
  return { chains, plain, plainChains, areaM2, ...packed };
}

/** Shelf-pack by height: tallest first, left to right, a new shelf when the row is full. Returns how
 * many chains fell off the bottom (they go plain) and the height actually used, so the canvas can be
 * cut to it instead of shipping 2048 rows of filler. */
function shelfPack(chains: SCBarkChain[], plain: SCBarkChain, bark: OakBarkSc): { overflow: number; usedH: number } {
  const pad = bark.padPx;
  chains.sort((a, b) => b.h - a.h);
  plain.x = 0;
  plain.y = 0;
  let x = pad + plain.w + pad,
    y = pad + Math.max(plain.h, 0) + pad,
    shelf = 0,
    overflow = 0;
  for (const c of chains) {
    if (x + c.w + pad > bark.atlasMaxPx) {
      x = pad;
      y += shelf + pad;
      shelf = 0;
    }
    if (y + c.h + pad > bark.atlasMaxPx) {
      c.w = 0;
      overflow++;
      continue;
    }
    c.x = x;
    c.y = y;
    x += c.w + pad;
    shelf = Math.max(shelf, c.h);
  }
  return { overflow, usedH: y + shelf + pad };
}

/** Build the layout for one grown tree. */
export function buildSCBarkAtlas(res: SCResult, o: OakSC, bark: OakBarkSc): SCBarkAtlas {
  const { chains, plain, plainChains, overflow, areaM2, usedH } = pack(res, o, bark);
  const nodeUv = new Float32Array(res.count * 6);
  const W = bark.atlasMaxPx;
  const H = Math.min(bark.atlasMaxPx, Math.max(64, Math.ceil(usedH / 8) * 8)); // cut the canvas to the used shelves
  const put = (node: number, c: SCBarkChain, arc: number): void => {
    const t = node * 6;
    nodeUv[t] = c.x / W;
    nodeUv[t + 1] = c.y / H;
    nodeUv[t + 2] = c.w / W;
    nodeUv[t + 3] = c.h / H;
    nodeUv[t + 4] = arc;
    nodeUv[t + 5] = c.len;
  };
  const { only } = childMaps(res);
  const covered = new Uint8Array(res.count);
  for (const c of chains) {
    let cur = c.node0,
      arc = 0;
    put(cur, c, arc);
    covered[cur] = 1;
    for (let k = 1; k < c.count; k++) {
      const nxt = only[cur]!;
      if (nxt < 0) break;
      arc += Math.hypot(res.pos[nxt * 3]! - res.pos[cur * 3]!, res.pos[nxt * 3 + 1]! - res.pos[cur * 3 + 1]!, res.pos[nxt * 3 + 2]! - res.pos[cur * 3 + 2]!);
      cur = nxt;
      put(cur, c, arc);
      covered[cur] = 1;
    }
  }
  for (let i = 0; i < res.count; i++) if (!covered[i]) put(i, plain, 0);
  return {
    w: W,
    h: H,
    pxPerM: bark.pxPerM,
    areaM2,
    patterned: chains.length - overflow,
    plainChains,
    overflow,
    plain,
    chains,
    nodeUv,
  };
}
