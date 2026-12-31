/* profile.ts - OAK3-N4: the user-facing tree parameters. SIZE, DENSITY, LEAF VARIANT and
 * SEASON are data; the growth/leaf code only reads derived rows and interpolated keyframes.
 * A profile hash identifies a tree, so the lab can cache growth and the seasons can change
 * colours with uniforms alone (no rebuild). One tree row (N5) plugs in here. */
import type { SotmRow } from '../../render/veg/tree/grow';
import { BROADLEAF_SPECIES } from './species/broadleaf';
import { CONIFER_SPECIES } from './species/conifer';
import type { SpeciesRow } from './species/broadleaf';
import { TREE_KIND_ALIASES } from '../../catalog/trees';

export type LeafVariant = 'skinny' | 'normal' | 'fat';

export interface TreeProfile {
  kind: 'broadleaf' | 'conifer';
  /** target crown height in metres; every length of the tree row scales from 12 m. */
  heightM: number;
  /** optional age; default is the tree row's 40 years. */
  ageYears?: number;
  /** 0.3 stressed .. 1 normal .. 1.5 lush: multiplies leaves per shoot. */
  leafDensity: number;
  leafVariant: LeafVariant;
  seed: number;
  /** continuous day of year, 0..365; the tree phenology interpolates it. */
  doy: number;
}

export const OAK_SIZES = { small: 6, medium: 12, big: 18, veryBig: 25 } as const;
/** OAK3-N14: the lab builds ONE max-density tree; live density culls rank < d/MAX_DENSITY. */
export const OAK_MAX_DENSITY = 2;

/** OAK3-N14b: the post-scale fill-year count a given height needs (0 at/below the reference). */
export function oakFillYears(heightM: number): number {
  const s = heightM / 12;
  return s > 1 ? Math.min(8, Math.max(1, Math.round(Math.log2(s * s) * 3.3))) : 0;
}
export type OakSize = keyof typeof OAK_SIZES;

export const SEASON_DOY = { spring: 120, summer: 200, autumn: 290, winter: 20 } as const;
export type SeasonName = keyof typeof SEASON_DOY;

export function defaultProfile(): TreeProfile {
  return { kind: 'broadleaf', heightM: OAK_SIZES.medium, leafDensity: 1, leafVariant: 'normal', seed: 1, doy: SEASON_DOY.summer };
}

/** OAK3-N7: a stable key for a profile. Revisiting the same kind/size/density/season reuses
 * the derived row object, which is also the key `growToCached` uses for the grown skeleton. */
export function profileHash(p: TreeProfile): string {
  return [p.kind, p.heightM, p.ageYears ?? 0, p.leafDensity, p.leafVariant, p.seed, Math.round(p.doy)].join('|');
}
const ROW_CACHE = new Map<string, SotmRow>();

/** Derive the growth+leaf row from a profile. The base row is tuned at 12 m; all lengths
 * scale by heightM/12, leaves keep a real-world size (a 25 m oak has the same 12 cm leaves). */
export function growTree(p: TreeProfile): SotmRow {
  const key = profileHash(p);
  const hit = ROW_CACHE.get(key);
  if (hit) return hit;
  const s = p.heightM / 12;
  const variant = p.leafVariant === 'skinny' ? { sizeM: 0.85, widthRatio: 0.5 }
    : p.leafVariant === 'fat' ? { sizeM: 1.15, widthRatio: 0.8 }
      : { sizeM: 1, widthRatio: 0.66 };
  const base = speciesRow(p).growth;
  const d = p.leafDensity;
  const per = (r: LeafRowRange, mul: number): readonly [number, number] => [Math.round(r[0] * mul), Math.round(r[1] * mul)];
  // N11c: grow the ACCEPTED 40-year architecture once, then scale its wood. Growing 80-100
  // years produced a contorted, slow, shrub-shaped tree; scaling keeps the right silhouette.
  const age = p.ageYears ?? Math.round(base.years * Math.min(1, s));
  const ros = base.leaf.rosette;
  const row: SotmRow = {
    ...base,
    years: age,
    scaleSkeleton: s,
    pipeExponent: 1.5,
    straightenBole: true, // rigid upright rotation; the sympodial drift failed the bole-lean gate
    // N11: a shoot is a species constant (5-20 cm), so internodes and leaves do NOT stretch.
    // Only the envelope and the space terms that must follow it scale; markers follow surface.
    // N11c: grow the REFERENCE (12 m) architecture, then scale the whole skeleton by s below.
    // Growing into the big envelope AND scaling would double the size (a 45 m "25 m" oak).
    envelope: { ...base.envelope, heightM: base.envelope.heightM, lobeAmp: base.envelope.lobeAmp },
    // N11c: grow the EXACT reference tree (all growth params at their base values); s scaling
    // of rootM/occupancyR/perceptR made the 40-year shed collapse for s=1.5 (big grew 12 nodes).
    rootM: base.rootM,
    internodeM: base.internodeM,
    voxelM: base.voxelM,
    occupancyR: base.occupancyR,
    perceptR: base.perceptR,
    // N11c: the accepted reference architecture is grown ONCE at its own marker density and
    // then scaled; scaling markers by s^2 made the 40-year grow 4x slower (8 s) without adding
    // any tips. Extra tips come from the post-scale outer-shell fill instead.
    markersFull: base.markersFull,
    // N11c step 3: extra SOTM years from the scaled tips, normal internode, markers only in the
    // outer ~15 % radius band. Measured tip growth is ~1.4x/year, so ~2.8 * log2(s^2) years are
    // needed to restore twigs-per-crown-area (the planner's log2(s^2) assumed a clean doubling).
    fillYears: oakFillYears(p.heightM),
    fillShellFrac: 0.15,
    clumps: base.clumps ? { ...base.clumps, sigmaM: base.clumps.sigmaM } : undefined,
    leaf: {
      ...base.leaf,
      sizeM: base.leaf.sizeM * variant.sizeM,
      perShootTip: per(base.leaf.perShootTip, d),
      perNode: per(base.leaf.perNode, d),
      // N11: ONE density number drives all three real effects of a dense crown.
      lastYears: Math.max(1, Math.min(28, Math.round((base.leaf.lastYears ?? 7) * d * Math.sqrt(s)))),
      rosetteSpacingM: (base.leaf.rosetteSpacingM ?? 0.02) / d,
      rosette: ros ? { ...ros,
        leaves: [Math.min(base.leaf.rosetteLeafCap ?? 12, Math.max(1, Math.round(ros.leaves[0] * d))),
          Math.min(base.leaf.rosetteLeafCap ?? 12, Math.max(1, Math.round(ros.leaves[1] * d)))] } : undefined,
    },
  };
  ROW_CACHE.set(key, row);
  return row;
}

type LeafRowRange = readonly [number, number];

/** The species row a profile selects. Pure data lookup - no code branch grows a kind. */
export function speciesRow(p: TreeProfile): SpeciesRow {
  return p.kind === 'conifer' ? CONIFER_SPECIES : BROADLEAF_SPECIES;
}

/** The lab's URL overrides. Defaults reproduce the tuned 12 m summer oak byte-for-byte. */
export function profileFromQuery(q: URLSearchParams): TreeProfile {
  const p = defaultProfile();
  const size = q.get('size');
  if (size && size in OAK_SIZES) p.heightM = OAK_SIZES[size as OakSize];
  if (q.has('heightM')) p.heightM = Math.max(1, Number(q.get('heightM')) || 12);
  const kind = q.get('kind') ?? q.get('species');
  if (kind && TREE_KIND_ALIASES[kind]) p.kind = TREE_KIND_ALIASES[kind]!;
  const d = Number(q.get('density')); if (d > 0) p.leafDensity = d;
  const v = q.get('leaf'); if (v === 'skinny' || v === 'normal' || v === 'fat') p.leafVariant = v;
  const seed = Number(q.get('seed')); if (seed > 0) p.seed = seed;
  // OAK3-N10 item 5: ?age=5 grows a juvenile tree so the by-age winter keep share can be plate'd.
  const age = Number(q.get('age')); if (age > 0) p.ageYears = Math.max(1, Math.min(80, age));
  const season = q.get('season');
  if (season && season in SEASON_DOY) p.doy = SEASON_DOY[season as SeasonName];
  if (q.has('doy')) p.doy = Math.max(0, Number(q.get('doy')) || 0);
  return p;
}
