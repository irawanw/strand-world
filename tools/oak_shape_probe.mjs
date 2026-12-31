/* oak_shape_probe.mjs - grow a hero-oak SHAPE ROW headless and print the numbers a
 * shape row has to answer (OAK1-L6): height, crown width, crown width/height, where
 * the crown starts, how many leaf cards, how much of the crown's own box they cover,
 * and the triangle bill. No browser, no GPU, no shots - a shot round costs a minute
 * and this costs 0.3 s, so the values get tried here and only the winner is shot.
 *
 * It grows the row through the SHIPPED mapping (src/render/scatter/heroPresetJson.ts +
 * treePresets.applyPreset), imported straight from the TypeScript with Node's type
 * stripping, so the probe cannot drift from what the lab draws.
 *
 * Usage (from the repo root):
 *   node --experimental-strip-types tools/oak_shape_probe.mjs [row.json ...] \
 *       [--set branch.angle.1=64,70,76] [--sections 9 | 9,9,3,2] [--gnarl .12,.3,.26,.16] \
 *       [--leafMul 3] [--name lab]
 * With no rows it measures the shipped hero row (oak_medium + its TB1 overrides) as
 * the baseline, then src/assets/hero/oak_lab.json if it exists.
 * `--set` stacks: a path with ONE value is fixed into the row, a path with a comma
 * list is swept over those fixed values. Outputs: one line per grown tree, and the
 * row's own overrides echoed. Writes nothing.
 * How to change safely: read-only tool; the rows it reads are the source of truth. */
import { readFileSync } from 'node:fs';

/* ez-tree 1.1 decodes its embedded textures with an Image at module load, and there is
 * no DOM here. The probe only reads GEOMETRY, so a stub that swallows the src is
 * enough - and it is deliberately loud if the library ever needs a real one. */
globalThis.Image = class {
  set src(_v) { /* headless: nothing decodes, nothing fires */ }
  addEventListener() {}
  removeEventListener() {}
};
globalThis.document = {
  createElementNS: (_ns, name) => (name === 'img' ? new globalThis.Image() : { style: {} })
};

const { applyPreset, PRESETS } = await import('../src/render/scatter/treePresets.ts');
const { presetFromJson } = await import('../src/render/scatter/heroPresetJson.ts');
const { HERO_V1 } = await import('../src/config/hero.ts');
const { Tree, BarkType, LeafType, Billboard } = await import('@dgreenheck/ez-tree');

const LS = HERO_V1.treeShape.lengthScale;
const RS = HERO_V1.treeShape.radiusScale;
const OAK_BARK = PRESETS.find((p) => p.species === 'broadleaf').bark;

/** The shipped row's overrides - the same fields heroAssets.HERO_OAK_SHAPE carries. */
const SHIPPED = { leafMul: 3, sections: 9 };

/** Axis-aligned box of a position attribute, over all three axes. */
function bbox3(attr) {
  const n = [Infinity, Infinity, Infinity];
  const x = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < attr.count; i++) {
    for (let k = 0; k < 3; k++) {
      const v = attr.getComponent(i, k);
      if (v < n[k]) n[k] = v;
      if (v > x[k]) x[k] = v;
    }
  }
  return { n, x };
}

/** SILHOUETTE FILL: rasterise the leaf cards (their real triangles, projected by
 * `pick`) into a 0.25 m grid and report what fraction of the crown's own bounding box
 * they cover. This is the number behind "the crown reads as a MASS with sky holes":
 * the shipped oak has 7 700 cards and still scores ~40 %, because they hang in thin
 * fishbone sprays over a tall box. A SOLID crown of any shape tops out near 78 % (an
 * ellipsoid in its own box); the sprite's own holes are not counted, so read the
 * number as a comparison between rows, never as an absolute. */
function silhouetteFill(geo, pick) {
  const g = 0.25; // metres per cell
  const lp = geo.getAttribute('position');
  const P = (i) => pick(lp.getX(i), lp.getY(i), lp.getZ(i));
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let i = 0; i < lp.count; i++) {
    const [u, v] = P(i);
    if (u < u0) u0 = u;
    if (u > u1) u1 = u;
    if (v < v0) v0 = v;
    if (v > v1) v1 = v;
  }
  const nu = Math.max(1, Math.ceil((u1 - u0) / g));
  const nv = Math.max(1, Math.ceil((v1 - v0) / g));
  const cells = new Uint8Array(nu * nv);
  const idx = geo.getIndex();
  const edge = (px, py, x1, y1, x2, y2) => (x2 - x1) * (py - y1) - (y2 - y1) * (px - x1);
  for (let f = 0; f < idx.count; f += 3) {
    const [au, av] = P(idx.getX(f));
    const [bu, bv] = P(idx.getX(f + 1));
    const [cu, cv] = P(idx.getX(f + 2));
    const minU = Math.floor((Math.min(au, bu, cu) - u0) / g);
    const maxU = Math.ceil((Math.max(au, bu, cu) - u0) / g);
    const minV = Math.floor((Math.min(av, bv, cv) - v0) / g);
    const maxV = Math.ceil((Math.max(av, bv, cv) - v0) / g);
    const d = edge(au, av, bu, bv, cu, cv) || 1; // the winding, so one sign test fits both
    for (let iv = minV; iv <= maxV; iv++) {
      for (let iu = minU; iu <= maxU; iu++) {
        if (iu < 0 || iv < 0 || iu >= nu || iv >= nv) continue;
        const p = u0 + (iu + 0.5) * g, q = v0 + (iv + 0.5) * g;
        const w = [edge(p, q, au, av, bu, bv), edge(p, q, bu, bv, cu, cv), edge(p, q, cu, cv, au, av)];
        if (w.every((x) => x * d >= 0)) cells[iv * nu + iu] = 1;
      }
    }
  }
  return (100 * cells.reduce((a, c) => a + c, 0)) / cells.length;
}

/** Where the crown IS, from its own vertices: the height of its widest row (as a
 * fraction of the tree's height - ref10/ref12 read ~0.45 H) and how much of the leaf
 * mass sits in the OUTER band of the crown (ref12: the leaves are a shell with sky
 * holes, and the inside of the crown shows the limbs). `r` is the radial distance
 * from the trunk axis, which is what both read. */
function crownShape(leafAttr, H, across) {
  const rows = new Map(); // y-bin -> max radial extent
  const R = across / 2;
  const band = 1.5; // metres: the "outer shell" depth of a 12 m crown (ref10/ref12)
  let outer = 0;
  for (let i = 0; i < leafAttr.count; i += 8) {
    const x = leafAttr.getX(i), y = leafAttr.getY(i), z = leafAttr.getZ(i);
    const r = Math.hypot(x, z);
    const k = Math.floor(y / 0.5);
    const cur = rows.get(k);
    if (cur === undefined || r > cur) rows.set(k, r);
    if (r > R - band) outer++;
  }
  let wideY = 0, wideR = -1;
  for (const [k, r] of rows) if (r > wideR) { wideR = r; wideY = k; }
  return {
    widestFrac: (wideY * 0.5) / H,
    shellPct: (100 * outer) / (leafAttr.count / 8)
  };
}

/** BARENESS (L6b, planner 22:40: "bare leafless twigs poke out of the crown - leaves
 * must reach every final twig, or cut those twigs"). A branch vertex above the crown
 * base with no leaf vertex within `reach` is a stick you can see. Cells turn it into a
 * lookup instead of a scan; the four highest are printed as x,y so a fix can be aimed
 * (near the axis and high = the terminal leader over the crown; far out = a twig tip
 * past its last card). */
function bareness(leafAttr, branchAttr, crownBaseY, reach = 0.45) {
  const cell = reach;
  const has = new Set();
  for (let i = 0; i < leafAttr.count; i++) {
    has.add(`${Math.floor(leafAttr.getX(i) / cell)},${Math.floor(leafAttr.getY(i) / cell)},${Math.floor(leafAttr.getZ(i) / cell)}`);
  }
  let bare = 0, total = 0;
  const worst = [];
  for (let i = 0; i < branchAttr.count; i++) {
    const x = branchAttr.getX(i), y = branchAttr.getY(i), z = branchAttr.getZ(i);
    if (y < crownBaseY + 0.5) continue;
    total++;
    const iu = Math.floor(x / cell), iv = Math.floor(y / cell), iw = Math.floor(z / cell);
    let near = false;
    for (let a = -1; a <= 1 && !near; a++)
      for (let b = -1; b <= 1 && !near; b++)
        for (let c = -1; c <= 1 && !near; c++) if (has.has(`${iu + a},${iv + b},${iw + c}`)) near = true;
    if (near) continue;
    bare++;
    worst.push({ x, y, z });
  }
  worst.sort((p, q) => q.y - p.y);
  return {
    pct: total ? (100 * bare) / total : 0,
    where: worst.slice(0, 4).map((w) => `${w.x.toFixed(1)}/${w.y.toFixed(1)}`).join(' ')
  };
}

/** WHERE the leaf mass sits, in rings from the trunk axis (L6b: "the crown is TWO blobs
 * with a sky hole down the middle - ref10/ref12 is ONE dome"). An even dome puts ~6 %
 * of its cards in the inner quarter of the radius, because that ring is 6 % of the
 * area; well under that and the middle is a hole between two side blobs. */
function rings(leafAttr, H) {
  const r = [];
  const cards = [];
  for (let i = 0; i < leafAttr.count; i += 8) {
    const x = leafAttr.getX(i), y = leafAttr.getY(i), z = leafAttr.getZ(i);
    const d = Math.hypot(x, z);
    r.push(d);
    cards.push([d, y]);
  }
  r.sort((a, b) => a - b);
  const R = r[Math.floor(r.length * 0.98)] || 1; // the crown's own edge, not one outlier
  const q = [0, 0, 0, 0];
  for (const v of r) q[Math.min(3, Math.floor((v / R) * 4))]++;
  /* The mid band is where the camera sees the hole: cards at 0.45-0.85 H, and how many
   * of them are within 45 % of the crown's radius (an even spread there is 20 %, since
   * that cylinder is 20 % of the band's area). */
  const band = cards.filter(([, y]) => y > 0.45 * H && y < 0.85 * H);
  const core = band.filter(([d]) => d < 0.45 * R).length;
  return {
    pct: q.map((n) => Math.round((100 * n) / r.length)),
    core: band.length ? Math.round((100 * core) / band.length) : 0,
    n: band.length
  };
}

/** CARDS PER AZIMUTH SECTOR (planner 23:40: "a WHOLE LEAFLESS LIMB"). Twelve 30-degree
 * sectors, each holding the sticks above the crown base against the leaf card centres.
 * A sector with sticks and (proportionally) no cards is a limb ez-tree really did not
 * leaf; a sector with both is a limb whose cards exist in the mesh and simply do not
 * FACE the camera, which is a billboard problem and no row value can fix it. */
function sectors(leafAttr, branchAttr, crownBaseY) {
  const N = 12;
  const stick = new Array(N).fill(0), card = new Array(N).fill(0);
  const bin = (x, z) => Math.floor(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * N) % N;
  for (let i = 0; i < branchAttr.count; i++) {
    if (branchAttr.getY(i) < crownBaseY + 0.5) continue;
    stick[bin(branchAttr.getX(i), branchAttr.getZ(i))]++;
  }
  for (let i = 0; i < leafAttr.count; i += 8) card[bin(leafAttr.getX(i), leafAttr.getZ(i))]++;
  const sAvg = stick.reduce((a, b) => a + b, 0) / N, cAvg = card.reduce((a, b) => a + b, 0) / N;
  const ratio = card.map((c, k) => c / (stick[k] || 1) / (cAvg / (sAvg || 1)));
  const thin = ratio.indexOf(Math.min(...ratio));
  return `cards/sector ${card.join(' ')} sticks ${stick.join(' ')} thinnest x${ratio[thin].toFixed(2)} sector ${thin}`;
}

/** Grow one row exactly the way heroAssets.buildHeroTree does, and describe it. */
function grow(raw, name, o = {}) {
  const preset = presetFromJson(raw, name, 'broadleaf', LS, RS, OAK_BARK);
  if (o.leafMul) preset.leaves = Math.round(preset.leaves * o.leafMul);
  const t = new Tree();
  applyPreset(t.options, preset, BarkType, LeafType, Billboard);
  if (o.sections) {
    for (const level of [0, 1, 2, 3]) {
      const v = typeof o.sections === 'number' ? (level < 2 ? o.sections : 0) : o.sections[level];
      if (!v) continue;
      t.options.branch.sections[level] = v;
      t.options.branch.segments[level] = v;
    }
  }
  if (o.gnarl) {
    const [g0, g1, g2, g3] = o.gnarl;
    t.options.branch.gnarliness = { 0: g0, 1: g1, 2: g2, 3: g3 };
  }
  t.generate();
  const branch = t.branchesMesh.geometry, leaf = t.leavesMesh.geometry;
  const b = bbox3(branch.getAttribute('position')), l = bbox3(leaf.getAttribute('position'));
  const H = Math.max(b.x[1], l.x[1]);
  const across = Math.max(l.x[0] - l.n[0], l.x[2] - l.n[2]);
  const crownH = l.x[1] - l.n[1];
  const tris = ((branch.index?.count ?? 0) + (leaf.index?.count ?? 0)) / 3;
  /* A card is a DOUBLE billboard: two perpendicular quads, so 8 vertices per card
   * (checked against the shipped tree: 7 700 cards = 140 final twigs x (54 + 1 tip),
   * 61 600 verts). */
  const cards = leaf.getAttribute('position').count / 8;
  const vol = (Math.PI / 6) * across * across * crownH; // ellipsoid m^3
  const shape = crownShape(leaf.getAttribute('position'), H, across);
  const bare = bareness(leaf.getAttribute('position'), branch.getAttribute('position'), l.n[1]);
  const ring = rings(leaf.getAttribute('position'), H);
  const sect = sectors(leaf.getAttribute('position'), branch.getAttribute('position'), l.n[1]);
  return `H ${H.toFixed(1)}m  crown ${across.toFixed(1)}m x ${crownH.toFixed(1)}m  ` +
    `across/H ${(across / H).toFixed(2)} (ref 1.0-1.1)  w/h ${(across / crownH).toFixed(2)}  ` +
    `crownBase ${l.n[1].toFixed(1)}m  widest ${shape.widestFrac.toFixed(2)}H (ref ~0.45)  ` +
    `shell ${shape.shellPct.toFixed(0)}%  rings ${ring.pct.join('/')}% core ${ring.core}%  ` +
    `bare ${bare.pct.toFixed(1)}% [${bare.where}]  ` +
    `cards ${cards}  cards/m3 ${(cards / vol).toFixed(1)}  ` +
    `${sect}  ` +
    `fill side ${silhouetteFill(leaf, (x, y) => [x, y]).toFixed(0)}% ` +
    `top ${silhouetteFill(leaf, (x, _y, z) => [x, z]).toFixed(0)}%  tris ${tris}`;
}

/* ---- CLI ---- */
const argv = process.argv.slice(2);
const sets = [];
const rows = [];
const ov = {};
let label = 'row';
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--set') {
    const [path, list] = argv[++i].split('=');
    sets.push({ path, values: list.split(',').map(Number) });
  } else if (a === '--name') label = argv[++i];
  else if (a === '--sections') {
    const v = argv[++i].split(',').map(Number);
    ov.sections = v.length === 1 ? v[0] : v;
  }
  else if (a === '--gnarl') ov.gnarl = argv[++i].split(',').map(Number);
  else if (a === '--leafMul') ov.leafMul = Number(argv[++i]);
  else rows.push(a);
}

function setPath(o, path, v) {
  const keys = path.split('.');
  let t = o;
  for (const k of keys.slice(0, -1)) t = t[k] ??= {};
  t[keys.at(-1)] = v;
}

const targets = rows.length ? rows : ['src/assets/hero/oak_medium.json', 'src/assets/hero/oak_lab.json'];
for (const file of targets) {
  let base;
  try {
    base = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    console.log(`${file}: absent, skipped`);
    continue;
  }
  const shipped = file.endsWith('oak_medium.json');
  const rowOv = shipped ? { ...SHIPPED, ...ov } : { ...ov };
  const name = shipped ? 'SHIPPED oak_medium' : label;
  const fixed = sets.filter((s) => s.values.length === 1);
  const sweeps = sets.filter((s) => s.values.length > 1);
  const baseRow = () => {
    // JSON round-trip, not structuredClone: this file is linted without a Node env.
    const j = JSON.parse(JSON.stringify(base));
    for (const s of fixed) setPath(j, s.path, s.values[0]);
    return j;
  };
  if (!sweeps.length) {
    console.log(`${name}\n    ${grow(JSON.stringify(baseRow()), name, rowOv)}`);
    continue;
  }
  for (const s of sweeps) {
    for (const v of s.values) {
      const j = baseRow();
      setPath(j, s.path, v);
      console.log(`${name}  ${s.path}=${v}\n    ${grow(JSON.stringify(j), name, rowOv)}`);
    }
  }
}
