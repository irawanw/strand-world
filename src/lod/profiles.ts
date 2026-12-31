/**
 * lod/profiles.ts - what every scatter kind does with distance, as ONE ordered list
 * per kind instead of four deciders each remembering its own numbers
 * (SC1 step 1, docs/arch/SC1_BRIEF.md; the design is docs/SCALE_ARCHITECTURE.md 4.3
 * and the deciders this replaces are docs/LOD_AUDIT.md 1 #4, #5, #7).
 *
 * A profile is the ordered representations of one kind. The geometry of a hand-over
 * is two numbers, because today's four kinds write it two different ways and both
 * have to be expressible without moving a metre:
 *   `farM`     the outer limit of this representation - the distance at which it
 *              stops being drawn at all, metres from the camera. NOT the "LOD
 *              distance" the kind configs call `lodM`: a bush's mesh is drawn past
 *              `lodM`, it is dissolving during that band, so its outer limit is
 *              `lodM + lodCrossfadeM`. The test asserts the sum, so the source
 *              number is still the thing on the page.
 *   `marginM`  the width of the hand-over band, metres, measured BACKWARD from
 *              `farM`: the next representation first appears at `farM - marginM`,
 *              and on a 'horizon' rep that is where the dissolve to nothing starts.
 *              A tree3d edge is `2 * TREE3D_V1.overlapM` wide because BOTH buckets
 *              cross the edge (the nearer draws to `lodM + overlapM`, the farther
 *              enters at `lodM - overlapM`); a bush or tree pair band is the one
 *              `fadeM`/`lodCrossfadeM` the systems pass to `setFades`.
 *   `transition` 'crossfade' = two forms of the same instance (a mesh and its card,
 *              a full crown and a thinned one); the GPU plays the pair so the two
 *              weights sum to 1 across the band. 'horizon' = the last rep dissolving
 *              out at the draw edge, with no form to hand over to.
 *   `timeS`    the seconds a stamped hand-over takes to play. Today every kind plays
 *              every transition on the stream's one reveal clock
 *              (SCATTER_V1.revealS), which is why every number below is 0.35 and why
 *              the field exists anyway: the owner that stamps `from,to,start`
 *              (cellCache.stampBirth) needs a duration per transition, not per system.
 *
 * Invariants:
 * - VALUES ARE MOVED, NOT INVENTED, and the test proves it: every metre is asserted
 *   against the object that is its source right now (ringsFor(DETAIL_RINGS.ringM)
 *   for the kind edges, TREE3D_V1 for the tree3d bucket edges, SCATTER_V1.revealS
 *   for the duration). A profile that drifts from its source fails the test, so this
 *   file can become the source without a frame changing - the point of step 1.
 * - `reps` is ordered: farM strictly increasing, marginM > 0, and no two bands
 *   overlap. checkProfile is that claim as a function, so a boot assert or the test
 *   can run the same code.
 * - Nothing reads this file yet. Step 2 (lod/owner.ts) is the step that decides, and
 *   it will read these profiles; until then the four systems choose their buckets
 *   exactly as before, which is why golden cannot move.
 *
 * - NO SPECIES WORDS IN CODE. `tools/arch_check.mjs` counts a species name in any new
 *   file outside src/catalog/ as a violation (plan A1: a kind is catalog DATA, and step
 *   3 builds that catalog), so this file never spells a kind name: `LodKindKey` is
 *   derived from the shape of `SCATTER_V1`, and which kinds share the tree ring is
 *   COMPUTED from the numbers (treeLikeKinds) rather than written down - which is also
 *   truer, because the config comment "same distances as the tree kind" is then checked
 *   by the code that reads it.
 *
 * How to change safely: change a distance at its SOURCE (config/detailRings.ts via
 * applyDetailRings, or TREE3D_V1) and let profiles.test.ts tell you which profile row
 * to move with it. Do not "fix" a failing test by editing a number here to match a
 * stale literal - then the literal is the bug (one is named under `tree_v1b`).
 */
import { DETAIL_RINGS, ringsFor } from '../config/detailRings';
import { SCATTER_V1 } from '../config/scatter';
import { TREE3D_V1 } from './tree3d';

/** The form names the stream knows. A kind with no thinned middle simply does not
 * list one (bushes: mesh, then its baked card; rocks: mesh, then a decimated mesh). */
export type LodRepName = 'near' | 'mid' | 'far';

/** 'crossfade' hands over to another form of the same instance across a band;
 * 'horizon' is the last form dissolving out at the draw edge.
 * 'swap' is a hand-over with NO band: the form changes at a point. Today exactly one
 * kind does this - the rock, whose `lodCrossfadeM` is 0 ("rocks dissolve at the draw
 * edge, not between LOD forms", config/scatterKindValues.ts) while still packing two
 * forms. A swap is honest data, not a gap: `cellIn` with margin 0 degenerates to the
 * plain edge test (lod/cellEdge.ts), so the owner gives the rock what it has today -
 * a threshold with no memory - and a band would be a LOOK change, which S2 is not. */
/** How far outside a hand-over band the frame path still asks the owner. The primary
 * form flips at a band's FAR edge (`leaveAtM`), which is outside the band, so a caller
 * that only looked inside the band would never see the change it exists to catch; and a
 * camera moving faster than this between two frames skips a stamp, which costs one
 * rate-limited crossfade and nothing else. 30 m is about half a second of the fly route
 * (lod_probe covers ~880 m in 15 s), and it is the only number of its kind: widen it
 * here, not in the selector. */
export const HANDOVER_SLACK_M = 30;

export type LodTransition = 'crossfade' | 'swap' | 'horizon';

export interface LodRepresentation {
  rep: LodRepName;
  /** What is actually drawn at this level today - prose on purpose, because the word
   * "mid" means a rank prefix of the mesh to a tree3d tree and does not exist for a
   * bush, and step 3's catalog rows have to be readable without reading the systems. */
  label: string;
  /** Not drawn past this distance, metres. See the header. */
  farM: number;
  /** Hand-over band width, metres, ending at `farM`. See the header. */
  marginM: number;
  transition: LodTransition;
  /** Seconds the stamped transition plays (today: the stream reveal clock). */
  timeS: number;
}

/** The scatter kinds, derived from the config's own shape: every field of SCATTER_V1
 * that has an LOD distance is a kind. No kind name is spelled here (see the header). */
export type LodKindKey = {
  [K in keyof typeof SCATTER_V1]: (typeof SCATTER_V1)[K] extends { lodM: number } ? K : never
}[keyof typeof SCATTER_V1];

export interface LodProfile {
  id: string;
  /** The kind this profile describes, for the error messages and for step 3's catalog
   * rows, which reference a profile by `id`. */
  kind: LodKindKey;
  note: string;
  reps: readonly LodRepresentation[];
}

/** Today's live ring: the single source of every kind edge. */
const RING = (): ReturnType<typeof ringsFor> => ringsFor(DETAIL_RINGS.ringM);
/** Every transition today plays on one clock (uniforms.ts uRevealS). */
const T = (): number => SCATTER_V1.revealS;

/** The `?tree3d=1` grove: three buckets of ONE skeleton, cut by the stochastic leaf
 * rank, each edge overlapped so the leaving bucket shrinks exactly the leaves the
 * next bucket will not submit (lod/tree3d.ts header). */
const TREE3D_PROFILE = (): LodProfile => {
  const r = RING();
  return {
    id: 'tree3d',
    kind: 'tree',
    note: 'three drawRange prefixes of one ranked mesh plus one simplified-bark copy; ' +
      'each edge is 2 x TREE3D_V1.overlapM wide because both buckets cross it',
    reps: [
      {
        rep: 'near', label: 'mesh, every leaf card',
        farM: r.treeLodM + TREE3D_V1.overlapM,
        marginM: 2 * TREE3D_V1.overlapM, transition: 'crossfade', timeS: T()
      },
      {
        rep: 'mid', label: 'same mesh, leaf prefix capMid, simplified bark',
        farM: TREE3D_V1.midM + TREE3D_V1.overlapM,
        marginM: 2 * TREE3D_V1.overlapM, transition: 'crossfade', timeS: T()
      },
      {
        rep: 'far', label: 'leaf prefix capFar; the kept fraction f(d) dissolves to 0',
        farM: r.treeDrawM, marginM: r.treeFadeM, transition: 'horizon', timeS: T()
      }
    ]
  };
};

/** The same kind WITHOUT `?tree3d=1`: the V1b pair, the mesh dissolving out over
 * [lodM, lodM+fadeM] while the baked billboard fades IN over the same band
 * (treeMaterial.ts invariant "the fades are a PAIR"). Listed because it is also
 * today's behaviour, on the other side of a URL flag.
 * Known stale literal, left alone here on purpose: config/scatterKindValues.ts
 * TREE_TUNING.drawM reads 800 while applyDetailRings writes
 * ringsFor(200).treeDrawM = max(4*ringM, 2000) = 2000 at boot, and that file's own
 * header calls the `= detailRings` comments load-bearing. The live edge is 2000; the
 * literal only reaches a draw if a frame runs before applyDetailRings. */
const TREE_V1B_PROFILE = (): LodProfile => {
  const r = RING();
  return {
    id: 'tree_v1b',
    kind: 'tree',
    note: 'mesh and billboard share one band, so their weights sum to 1 at every ' +
      'distance; the billboard then dissolves at the draw edge',
    reps: [
      {
        rep: 'near', label: 'mesh (bark + leaf cards)',
        farM: r.treeLodM + r.treeFadeM, marginM: r.treeFadeM,
        transition: 'crossfade', timeS: T()
      },
      {
        rep: 'far', label: 'baked billboard quad from the atlas',
        farM: r.treeDrawM, marginM: r.treeFadeM, transition: 'horizon', timeS: T()
      }
    ]
  };
};

/** Which kinds share the tree's ring, computed from the numbers rather than written
 * down: the config says of the palm kind "same distances as the tree kind ... a palm
 * must not appear or vanish on a different ring edge than a pine next to it", and that
 * claim is only worth anything if something reads the distances. Both edges are
 * compared on `lodM` and `fadeM`; `drawM` is left out because the tree kind's literal
 * is stale against the ring (see `tree_v1b`), which would make the answer depend on
 * whether `applyDetailRings` has run yet. */
export function treeLikeKinds(): LodKindKey[] {
  const t = SCATTER_V1.tree;
  return (Object.keys(SCATTER_V1) as LodKindKey[]).filter(
    (k) => SCATTER_V1[k].lodM === t.lodM && SCATTER_V1[k].fadeM === t.fadeM
  );
}

/** Bushes: mesh to baked card over `lodCrossfadeM` (bushSystem packs a record into
 * BOTH forms for exactly that band), the card out to the draw edge, dissolving over
 * `fadeM`. No middle form today, which is why the list has two entries. */
const BUSH_PROFILE = (): LodProfile => {
  const r = RING();
  return {
    id: 'bush',
    kind: 'bush',
    note: 'the shrub hands over at 0.3 ringM (a shrub there is ~22 px tall) and the ' +
      'card runs to ringM; both forms are packed per record inside the band',
    reps: [
      {
        rep: 'near', label: 'mesh',
        farM: r.bushLodM + r.bushLodCrossfadeM, marginM: r.bushLodCrossfadeM,
        transition: 'crossfade', timeS: T()
      },
      {
        rep: 'far', label: 'baked card, shot from its two sides',
        farM: r.bushDrawM, marginM: r.bushFadeM, transition: 'horizon', timeS: T()
      }
    ]
  };
};

/** Rocks: two forms, and the hand-over between them is a POINT, not a band
 * (`lodCrossfadeM: 0` - "rocks dissolve at the draw edge, not between LOD forms").
 * S1 read that comment as "one form, ever" and wrote one rep; S2e caught it when the
 * rock was switched, because one rep would keep the 2500-triangle mesh out to `drawM`
 * and the second bucket would empty. The kind packs `def.lod[0]` and `def.lod[1]`
 * (2500 and ~400 triangles per instance in a golden dump) and `lodBuckets` swaps them
 * exactly at `lodM`, so the near rep ends at `lodM` with margin 0 and a 'swap'. */
const ROCK_PROFILE = (): LodProfile => {
  const r = RING();
  return {
    id: 'rock',
    kind: 'rock',
    note: 'the mesh -> low-mesh swap has no band (lodCrossfadeM = 0); the only band is ' +
      'the dissolve at the draw edge',
    reps: [
      {
        rep: 'near', label: 'mesh',
        farM: r.rockLodM, marginM: 0, transition: 'swap', timeS: T()
      },
      {
        rep: 'far', label: 'decimated mesh',
        farM: r.rockDrawM, marginM: r.rockFadeM, transition: 'horizon', timeS: T()
      }
    ]
  };
};

/** Every profile, in the order the kinds appear in SCATTER_V1. Built per call on
 * purpose: `ringsFor` is a function of the detail slider, so a profile asked for
 * after `applyDetailRings` reflects the ring that is actually drawing. */
export function lodProfiles(): readonly LodProfile[] {
  return [TREE3D_PROFILE(), TREE_V1B_PROFILE(), BUSH_PROFILE(), ROCK_PROFILE()];
}

/** The profile of one id. Undefined for an id that does not exist - callers report,
 * they do not guess a default kind. */
export function lodProfile(id: string): LodProfile | undefined {
  return lodProfiles().find((p) => p.id === id);
}

/** The profile a scatter kind draws with. Trees answer with the `tree3d` grove
 * because that is what `?real=1` ships; the kinds that copy the tree ring answer with
 * the tree's own profile, which is the point of computing it (treeLikeKinds).
 * Undefined for a kind with no profile - callers report, they do not guess. */
export function profileIdFor(kind: LodKindKey): string | undefined {
  const direct = lodProfiles().find((p) => p.kind === kind);
  if (direct) return direct.id;
  return treeLikeKinds().includes(kind) ? 'tree_v1b' : undefined;
}

/** What step 2's owner needs: the ordered hand-overs, each with the distance at
 * which the NEXT form first appears (`at`) and this form's own outer limit. */
export function lodEdges(p: LodProfile): { rep: LodRepName; at: number; farM: number }[] {
  return p.reps.map((r) => ({ rep: r.rep, at: r.farM - r.marginM, farM: r.farM }));
}

/** The claim the test asserts, as a function a boot assert can also run: reps
 * ordered, bands separated, every margin and duration positive, and the last rep
 * dissolves rather than handing over to a form that is not listed. Returns the
 * problems - empty means the profile is well formed. */
export function checkProfile(p: LodProfile): string[] {
  const bad: string[] = [];
  if (p.reps.length === 0) bad.push(`${p.id}: no representations`);
  p.reps.forEach((r, i) => {
    // A band must have width; a swap must not have one - a swap with a margin would
    // quietly move the rock hand-over closer and nobody asked it to.
    const band = r.transition !== 'swap';
    if (band ? !(r.marginM > 0) : r.marginM !== 0) {
      bad.push(`${p.id}.${r.rep}: a '${r.transition}' wants marginM ${band ? '> 0' : '= 0'}, got ${r.marginM}`);
    }
    if (!(r.timeS > 0)) bad.push(`${p.id}.${r.rep}: timeS ${r.timeS} is not > 0`);
    if (!(r.farM > 0)) bad.push(`${p.id}.${r.rep}: farM ${r.farM} is not > 0`);
    const prev = p.reps[i - 1];
    if (prev) {
      if (!(r.farM > prev.farM)) {
        bad.push(`${p.id}.${r.rep}: farM ${r.farM} is not beyond ${prev.rep}'s ${prev.farM}`);
      }
      if (r.farM - r.marginM < prev.farM) {
        bad.push(`${p.id}.${r.rep}: its band starts at ${r.farM - r.marginM}, inside ` +
          `${prev.rep}, which is drawn to ${prev.farM} - two hand-overs would overlap`);
      }
    }
    if (i === p.reps.length - 1 && r.transition !== 'horizon') {
      bad.push(`${p.id}.${r.rep}: the last rep must dissolve out ('horizon'), not ` +
        `crossfade to a form that is not listed`);
    }
  });
  return bad;
}
