# TREE_ARCH — the oak generator as a growth model, not a repair chain

OAK3-ARCH Step 2 (planner 11:12, skeleton from the planner's code hints 11:45). Design only: **no tree
code changes until the planner accepts this.** Read with `TREE_ARCH_AUDIT.md` (Step 1), which lists the
11 post-growth passes and the 12 DELETE verdicts this design makes unnecessary.

## 0. Both open defects, verified in code first (planner 11:30 asked for the cause)

**A1 - the trunkUp slab is a second tube, and it is the trunk growing a second child.** Measured on
`growOakSC(OAK_SC_V1)` (children of order-0/1 nodes, excluding the child that carries the biggest
subtree - that one IS the chain's continuation):

| host | child | angle off the host's own heading | child r / host r | subtree the child carries | closest the child's run comes to the host's axis |
|---|---|---|---|---|---|
| 35, trunk (level 0), 0.61 H | 36 | **0°** | 0.130 / 0.147 = **0.88×** | **1248 nodes** | **0.02 m** — inside the trunk's own surface |
| 93, limb (level 1), 0.63 H | 347 | 12° | 0.65× | 602 | 0.13 m |
| 61, limb, 0.39 H | 1127 | 3° | 0.36× | 511 | 0.08 m — inside |
| 104, limb, 0.70 H | 387 | 13° | 0.58× | 461 | 0.09 m — inside |

8 750 second children of order-0/1 nodes leave within 15° of their host's heading; 4 580 of them start
inside the parent's swept surface. The cause is exactly what the planner read: `stepOnce`
(`spaceColonize.ts` 141–172) grows a node off any pulled node, and the `kids >= 2` guard added in SC2j
is `&& level >= 2` — **the trunk and the limbs are exempt**. A trunk node at the leader's division is
pulled straight up, `steer` returns ~(0,1,0), and a second child is born going up beside the leader;
the pipe model then makes it thick because it carries a subtree. Two tubes at 0.02 m from each other
skin into one silhouette, and the edge of a tube running up along another tube is the straight-edged
board. That is also why SC2j's ring-step gate found its worst ring at 0.61 H, and why SC2k's collar
change did not touch the slab.

**A2 - the thick cut-looking ends are pipe-model hubs, not chain ends.** Measured at the planner's
threshold (a node fatter than 1.6× its thickest child, and above the builder's tip skip
`tipSkipFrac × trunkRadiusM` = 0.0057 m, so the mesh actually draws it): **74 nodes, worst 3.02×**
(node 74, a level-1 limb at 0.48 H: r 0.062 m, thickest child 0.021 m, 414 children), 9 of them with
≥ 3 children, all 74 on the scaffold. SC2k's gate reported 0 of 84 because its population is a *data*
chain end (a scaffold node with no scaffold child) — a hub has children, so the gate skips every one of
these. Second mechanism: a terminal ring is a ring with no child ring to continue to, so the surface
stops on a flat ring edge, which is a saw cut whatever its ratio.

Both are unrepresentable in the design below: a metamer has **one** apical continuation and **at most
one** lateral bud (§1), and the radius rule makes a one-child node exactly its child's radius (§4).

## 1. Model

**Palubicki, Karagol, Ijiri, Iba & Greller, "Self-organizing tree models for image synthesis",
SIGGRAPH 2009** — bud-based metamer growth — with **Borchert–Honda apical dominance** for the
acropetal vigour, **Runions et al. 2007** space colonization used only as a bud's *perception* of light
and occupancy, per-metamer **tropisms** with a bounded turn, and **branch shedding**. Weber–Penn
stays only as an optional training seed for the first years (§7), never as a hard frame.

Why this and not another repair: every pass in the audit's repair table corresponds to one mechanism
that is missing here.

| today's repair | the mechanism that makes it unnecessary |
|---|---|
| `spreadHubs`, the `kids >= 2` cap, `subTwigs` | one apical + ≤ 1 lateral bud per metamer, rolled by phyllotaxis |
| `untwirlTips`, `unhookTips`, `limitTurn`, `limitCurvature`, `smoothChains`, `straightenThickChains` | the direction of a new metamer is `normalize(dirPrev + ξ·V + η·g)` with `dirPrev` weighted 1 — the turn per metamer is bounded by construction |
| `scaffoldRadii` floors, `capOffScaffold`, `blendTrunkSteps`, `fadeScaffoldEnds` | Borchert–Honda λ decides who is thick; the pipe model is applied once (§4) |
| `growCrownLimbs`, `forkTips`, `growLaterals`' authored angles | lateral buds at `branchAngle` and `phyllotaxisDeg`; a dominant lateral IS the leader's division |
| `shiftSubtree` | nothing moves a node after it is grown |
| the authored `kinkRad` elbows and the chord/arc fight | `apicalAbortP`: the apical bud dies and a lateral takes over (sympodial growth, Hallé's Rauh/Troll architecture) — the real cause of an oak's zigzag |
| shedding: absent today, so the oak interior is dense | low-vigour branches die and are removed (§3.5) |

## 2. Data contract (`src/render/veg/tree/types.ts`)

```ts
export interface Metamer {            // one internode + its two buds: the ONLY node type
  parent: number;                     // -1 at the root
  main: number;                       // the metamer that continues this axis (apical), -1 if none
  lat: number;                        // the axillary lateral child, -1 if none; AT MOST ONE
  p0: Vec3; p1: Vec3;                 // base, tip
  dir: Vec3;                          // growth direction of this internode
  order: number;                      // 0 trunk, +1 each time a lateral becomes an axis
  year: number;                       // when it was grown: age for radius, bark, shedding
  q: number;                          // light/space this year (basipetal sum)
  v: number;                          // vigour this year (acropetal, Borchert-Honda)
  apicalAlive: boolean; latAlive: boolean;
}
export interface Skeleton { m: Metamer[] }   // readable first; SoA later if it is slow
export interface Radii { r: Float32Array }   // one pass, §4
```

Three invariants, each a unit test, each the reason a defect cannot happen:

1. `main` ≤ 1 child, `lat` ≤ 1 child, and a `lat` child's `order` is `parent.order + 1`.
   → tufts (47 children), hubs (414 children) and parallel duplicate tubes (A1) are unrepresentable.
2. A child's first internode leaves its parent at `branchAngle[order]` ± jitter, never within
   `minInsertionDeg[order]` of the parent's `dir`, and its `p0` may not lie inside the parent's swept
   cylinder (`|offset| < r_parent + r_child` rejected). → the slab (A1) cannot be built even by jitter.
3. `parent < index` for every metamer (every pass is a single forward or backward walk, no sorting).

Stages are pure: `Skeleton → Skeleton` for a year, `Skeleton → Radii`, `Skeleton + Radii → chains`,
`chains → mesh`. No stage knows about a later one, and none may move a node another stage placed.

## 3. One growth year (`src/render/veg/tree/`, one small pure function per step)

**3.1 `budEnv.ts` — perception.** Markers are sampled from the crown's target silhouette
(`scEnvelope.ts` survives as a SHAPE, not a wall; see objection O5). Each live bud (apical at `p1` with
`dir`; lateral at `p1` with its own insertion direction) perceives markers within `perceptR` (≈ 4–6
internodes) inside a cone of `perceptAngle` (≈ 90°); **each marker belongs to the closest perceiving
bud only** (Palubicki's competition rule). `Q_bud` = the normalised marker count it won, and its optimal
direction `V = normalize(Σ (marker − bud))`. Reuse `ScGrid` for the queries.

**3.2 `allocate.ts` — basipetal Q.** One reverse walk: `q[m] = Q_apical + Q_lateral + q[main] + q[lat]`.
This is the tree's own light accounting: a branch in the shade has small `q`, and nothing downstream
needs to know why.

**3.3 `allocate.ts` — acropetal vigour (Borchert–Honda).** With `v_root = α · q_root`, and at each
metamer, `Qm = q[main]`, `Ql = q[lat]`, `d = λ·Qm + (1−λ)·Ql`:

```
v_main = v · λ·Qm / d        v_lat = v · (1−λ)·Ql / d
```

`λ` is the one number that makes "the scaffold dominates" true — oak 0.50–0.55 (a broad, spreading
crown), an excurrent conifer 0.70+, a birch 0.60 with weeping tropism on order ≥ 2 (§7). It replaces
`scaffoldRadii`'s floors, `capOffScaffold`'s `scChildFrac`, and `growCrownLimbs` entirely: a limb is
thick because it won the resources, and the leader divides when a lateral's `v` beats the apical's.

**3.4 `extend.ts` — shoot extension.** A bud with `v ≥ 1` grows `n = min(floor(v), maxMetamersPerYear)`
metamers of length `internodeM(age)` (shrinking with age, so the outer twigs get short and dense).
Direction per new metamer: `dir = normalize(dirPrev + ξ·V + η·g)` with `g = (0,−1,0)` (η < 0 grows up);
`dirPrev` carries weight 1 and ξ, η ≈ 0.1–0.3, so the turn per metamer is bounded without a pass. Each
new metamer carries exactly one lateral bud at `branchAngleDeg[order]` off `dir`, rolled by
`phyllotaxisDeg` (137.5°, or 144° for a 2/5 phyllotaxy) from the previous one. Markers within
`occupancyR` of a new tip are killed (Runions' occupancy rule).

**3.5 `shed.ts` — shedding.** After allocation, an axis whose `q / metamers` is under `shedRatio` for
`shedYears` consecutive years dies and is removed. This is what gives ref10's open interior and long
bare low limbs — today that look is impossible without a pass. Consequence for the mesh: see objection
O4 (a shed end must not become a new saw cut).

**3.6 Years.** Repeat for `years` (a 12 m oak ≈ 25–40). The fine outer haze the SC2i `subTwigs` pass
hangs on is then simply what years 20–40 grow, with `internodeM` small and `v` low at the crown's edge.

## 4. Radius — one pass, after growth (`radii.ts`)

Pipe model, `r^pipeN = r_main^pipeN + r_lat^pipeN` with `pipeN ≈ 2.0–2.5`, terminal `r = tipRadiusM`,
walked once from the tips down. Nothing else: no floor, no cap, no blend, no fade, no re-clamp.

- A node with one child comes out **exactly its child's radius** → a chain tapers continuously, so the
  2.5–3.0× hub steps of A2 cannot be authored.
- A node whose children were shed has fewer/smaller children, so it thins at that point — a real
  branch scar — instead of holding an authored floor to the last ring.
- The root flare stays a mesh deform near the ground (`OakFlare` and `radAt` are untouched).
- `subtreeCount` / `subtreeTopY` stay (the audit marks them KEEP): the pipe model needs mass.

## 5. Mesh — keep what works, delete the offsets

Keep `scFrames.chainFrames` (one parallel-transport frame method), `scRing.ringVerts` (one uv rule, arc
true, the `radAt` hook), `scTubes.planRings`/`emitSkin` (rings per metre, the cone across a steep fork),
and all of `scBarkAttrs.fillMacro` plus the bark scan/atlas: **the bark is untouched.**

Delete `barkSwells`' collar offset and `smoothCollar` (SC2k's band-aid), and the per-node centre
offsets. A junction is: the child tube starts inside the parent (`p0` pulled back along `dir` by
`0.5 · r_parent`) **plus the existing join-ring machinery** — see objection O3, because "just start it
inside" is the SC2b configuration that produced the uv collar bug and the fan/comb artefacts at steep
forks.

**Add one attribute: `vnode` (vertex → metamer index).** The builder computes it today and throws it
away (`buildSCTubes` keeps it as a local). Without it, no gate can measure the emitted surface per ring
— which is why SC2k could not write the ≤ 8 %/ring gate the planner asked for, and why A2's stub gate
must be written on it: *for every tube end cap, `r_cap / max(r_child continuing within 30°) > 1.6` is a
visible stub*. With it, the trunk's surface step, the stub gate and the ring gates all become
one-liners on the geometry the eye actually sees.

## 6. Where today's gates go

`tools/oakScaffoldGates.mjs` and `tools/oakTwigGates.mjs` stop being targets to tune patches against
and become **regression checks on the new pipeline's output**: silhouette widest row 0.30–0.40 H,
W/H in the full camera 1.0–1.15, twig-run median 0.2–0.4 m, 0 loops, 0 bristles, ≤ 2 children per node,
no turn > 40° per node, ring step ≤ 8 %, stub ratio ≤ 1.6. They run in CI against `?sc=lines` data, so
a design change that regresses ref10's shape is caught without a plate.

## 7. Species and size are rows only (`src/config/trees/oak.ts`)

```ts
years, internodeM(ageFn), maxMetamersPerYear,
branchAngleDeg[order], minInsertionDeg[order], phyllotaxisDeg,
lambda, alpha, perceptR, perceptAngleDeg, occupancyR,
xi, eta[order], apicalAbortP, shedRatio, shedYears,
pipeN, tipRadiusM, envelope { heightM, splitFrac, widestFrac, topSpanFrac, ... }
```

- **oak small / medium / big / very big** = `heightM` + `years` + the envelope row; everything else is a
  function of height, so the same file generates a 4 m sapling and a 20 m veteran (the SC-P
  self-normalising gates already assume this).
- **leaf skinny / fat** (the user's SC3) = a leaf row: card shape, size, angle, density per order — no
  growth change.
- **a second species = a new file with the same shape.** Birch on paper: `λ 0.60`, `branchAngleDeg`
  35–50, `eta[order ≥ 2] = +0.15` (weeping), `shedRatio` high with `shedYears 2` (self-pruning),
  `pipeN 2.0`, `years 18`, a narrow envelope (`widestFrac 0.22`) → a slender bole with a light, drooping
  crown, no new code. Pine: `λ 0.75` excurrent, `branchAngleDeg` 55–70 with `eta` negative on order 1
  (up-curved laterals), `apicalAbortP 0` (no sympodial zigzag), whorls by `phyllotaxisDeg` on a
  2/5 spiral.
- **Training seed (optional, per B4):** years 1–3 may take lateral azimuth/angle from the row (alternate
  ~140°, angle by height) so the main limbs land where ref10's do; from year 4 the model decides
  everything. If step 3's picture matches ref10 without it, delete the option.

## 8. Migration

- New path lives in `src/render/veg/tree/` and is selected by a row `generator: 'sotm' | 'sc2'`;
  `?sc=mesh` stays the lab's entry point and `?gen=sc2` keeps the old tree alive for **one** review
  round.
- Then delete, in this order (each deletion is its own commit with a picture): `straightenThickChains`,
  `smoothChains`, `limitCurvature`, `limitTurn`, `untwirlTips`, `unhookTips`, `shiftSubtree`,
  `spreadHubs`, `scTwigOrder` (`subTwigs`), `scaffoldRadii`'s floors, `capOffScaffold`,
  `blendTrunkSteps`, `fadeScaffoldEnds`, `scLeaders`, the leader stats inside `spaceColonize`
  (`leaderOf`, `leaderLean`, `isLeaderHead`, `lastTrunk`). 12 files' worth of repairs, ~450 lines.
- Kept regardless: `scEnvelope` (as the target shape), `scFrames`, `scRing`, `scTubes` (minus offsets,
  plus `vnode`), `scBarkAttrs.fillMacro`, the flare, the bark bake, `subtreeCount`/`subtreeTopY`,
  `growNode`-equivalent appender, and the gate tools.
- The `Grow` SoA arrays are replaced by `Metamer`/`Skeleton`; `SCResult` keeps its shape long enough for
  the mesh layer to be untouched during the migration.

## 9. Steps, each ≤ 2 h, each with a gate and a picture (planner reviews the diff each time)

| # | build | gate | picture | clock |
|---|---|---|---|---|
| 1a | `types.ts` + `budEnv.ts` + unit tests | invariants 1–3 hold; each marker won by exactly one bud | — | start 14:00, due 16:00 |
| 1b | `allocate.ts` (Q + Borchert–Honda v) | `Σ v_children = v_parent`; `v` sums to `α·q_root` at the root; λ sweep prints who dominates | — | +2 h |
| 1c | `extend.ts` one year | turn per metamer ≤ the row's cap by construction; ≤ 1 lateral per metamer; no `p0` inside the parent's cylinder | `?sc=lines&gen=sotm` of year 1 | +2 h |
| 2 | years loop + shedding + `radii.ts` | stub ratio ≤ 1.6 everywhere; hub children ≤ 2; 0 loops; build cost ≤ the SC2 tree's 1.5 s at equal nodes | `?sc=lines` full/field next to ref10 | +2 h |
| 3 | `apicalAbortP` + the training seed | limb count 5–7, insertion angles in the row's band, chord/arc 0.82–0.92 as a regression check, W/H 1.0–1.15 in the full camera | `?sc=lines` vs ref10 | +2 h |
| 4 | `chains.ts` → the existing tube builder + `vnode` on the geometry | ring step ≤ 8 % measured on emitted vertices; stub gate on caps; frame ms ≤ today's 16.6 ms p50 | `?sc=mesh` full/field/trunkUp/trunk2m; bark luma < 4 | +2 h |
| 5 | delete the old passes; the four size rows; the birch row | `npm run check` green with the old gates as regression checks; `?gen=sc2` gone | one picture per size row | +2 h |

## 10. Library survey (what we do not have to write)

- **`@dgreenheck/ez-tree` 1.1.0 — MIT, zero dependencies, already in `package.json`.** Read locally
  (`node_modules/@dgreenheck/ez-tree/src/lib/tree.js`, 841 lines): it is the three.js *Branch*
  generator style — `levels`, `sections`, `radius`, `length`, `gnarliness`, `angle`, `force`, species
  presets (Ash/Aspen/Birch/Oak/Pine) and billboard leaves. Greps for `winningBid`, `apicalDominance`,
  `tropism`, `pruneRatio`, `resource`, `branchOrder` return nothing: **there is no bud model, no
  resource transport, no pipe-model radius** — radii are per-level constants. It cannot produce ref10's
  scaffold, and it is already doing the job it is good at (the card vegetation in `oakLeaf.ts`/`vegJob`).
  Verdict: keep for what it does, do not build the oak on it.
- **proctree.js / other JS or TS SOTM or space-colonization libraries**: I could not verify any of them
  this session — this box has no web-search key (`web_search` fails with a missing `DEEPSEEK_API_KEY`)
  and I did not want to cite a licence I had not read. The planner's own read is that there is no
  well-maintained JS one; writing it from the paper behind our own interface is the plan, and step 1a's
  `types.ts` is the seam a library could be dropped into later.
- **Blender Sapling** (GPL): ideas only — its "taper", "branches split angle" and "length/size over
  branch level" curves are the same knobs as §7's rows, which is a useful cross-check of the row list.
  No code.

## 11. Objections to the planner's design, with evidence

**O3 — "a junction is the child tube starting inside the parent radius" is not enough; keep the join
rings.** Evidence: `scTubes.ts` 223–224 records that sampling the parent's circle at a steep fork
(60°+) collapsed into the fan/comb artefacts, and the SC2b "collar bug" (`emitJoinRings`' chain-start
ring, added in `98c6c61d`) was the uv half of the same problem: a child tube starting inside the parent
with the parent's circle sampled at the child's angles drags the parent's uv rectangle across the
strip. So delete the collar *offset* (SC2k proved the offset is the slab-adjacent artefact) but keep
`emitJoinRings` + `emitSkin`'s cone path, and keep the halfway ring — it is a uv-continuity device, not
a repair. Cost: none, it is already written and tested by the bark luma gate.

**O4 — shedding needs a stub policy, or it re-creates the A2 defect at the shed point.** The hint's step
5 removes a dead branch from the data; the mesh then has a terminal ring where the branch left — a flat
edge, which is exactly what the eye reads as a saw cut (A2's second mechanism). Propose: shedding marks
`main`/`lat` as `-1` and keeps the metamer; the radius rule thins that node to its surviving children;
and the mesh closes a terminal ring with a two-ring rounded cap (a shallow dome) instead of stopping on
a flat ring. Cheap, and it also fixes today's blunt tips without `forkTips`.

**O1 — the year loop needs a node budget and a cost gate.** Evidence: the current tree is 28 237 nodes
and 414 steps at 1.5 s; SOTM with one metamer per internode over 25–40 years, with `n = floor(v)`
metamers per bud per year, multiplies buds by years — the paper's trees are grown once, offline, for a
still image. We generate at load, in a worker, for 1000 kinds. Propose `maxMetamersPerYear`, a
`maxMetamers` budget per tree with the vigour scaled down when the budget binds (the tree gets denser
rather than bigger), and step 2's gate pricing the build (≤ 1.5 s at equal node count, and a second
preset at 8 000 nodes for the far LOD tier).

**O2 — `q` must include the leaf/terminal mass, not only bud perception.** Palubicki's acropetal signal
is auxin from buds *and* leaves; the hint's 3.2 basipetal sum is over bud `Q` only, so a long bare limb
and the same limb with leaves score the same and shedding cannot see defoliation. Cheap fix inside the
same walk: `Q_terminal += leafMass` for a metamer with no live buds (oak rows set `leafMass`), which
also gives the model a reason to keep the outer twigs alive.

**O5 — the envelope must be a per-year target, not a shape the crown is clamped to.** Evidence: SC2i's
`envelopeHalfWidth` is a wall — `shiftSubtree` has to re-clamp every repair move against it, and the
ceiling clamp refused a swing that would have pushed a twig past `heightM`, leaving a 114° hook
(SC2j's report). In the new model, resample the marker cloud each year from the target silhouette scaled
by `min(1, year / years)`: buds grow toward it, nothing is ever clamped to it, and `outside()` disappears
from the growth path entirely.

**O6 — agree with dropping the Weber–Penn scaffold, but keep the audit's `chainFrames` note in view for
the tube count.** With `main`/`lat` links, `chains.ts` follows `main` from each axis start, so the
number of tubes equals the number of axes (oak: 1 trunk + 6 limbs + ~40 sub-axes), which is *fewer*
tubes than today's per-chain rings and cheaper to skin. Worth measuring in step 4: today's mesh is
176 918 tris at 4 draw calls; the row `ringSegments` may need a re-tune once chains are true axes.

**O7 — one small thing the deletion list should not delete: `subtreeCount`/`subtreeTopY` and
`childIndex`.** The pipe model and every gate walk the tree by children; they are 30 honest lines and
they are already shared.

## 12. Open questions for the planner

1. Step 2's node budget: is 8 000 metamers the right ceiling for a far-tier oak, and should the budget
   bind by shrinking vigour (denser) or by ending the years earlier (younger-looking)?
2. Shedding: keep the shed scar in the mesh (O4's dome) or model a real pruned stub (a short dead
   branch kept for N years)? ref10's low limbs look pruned, not broken.
3. Is the training seed (§7) wanted at all, or do we accept whatever limb azimuths phyllotaxis gives us
   and judge only the silhouette?
4. `?gen=sc2` for exactly one review round, then delete — confirm, because until it is deleted the
   structure ratchet counts both pipelines.

## 13. Parked after OAK3-3 (user 17:00 "stop tuning for now then add leaf" - OAK3-5 froze growth tuning)

The four open items of the OAK3-3 review (planner 16:55) are PARKED, not forgotten; nobody may tune
them while the leaf work (OAK3-5b/c) runs, and the next growth task starts from this list:

1. **Trunk ring steps from the posture hinge.** trunk2m showed horizontal shelves at y≈250/460/600:
   writeJoint's hinge rotates each bole segment but not the wood it carries, so every bole joint is a
   small kink and the 16-seg rings step. Design hint kept from the review: REMOVE the mechanism, do
   not tune it - `gravityBendingStrength` per order (order 0 = 0, reaction wood holds the stem),
   `postureCorrectDegPerYear: 0`, delete the hinge if lean ≤ 3°; if lean persists it is one-sided
   light, so raise order-0 gravitropism η instead. Gate: lean ≤ 3° + ring-step ≤ 15 % of r on order 0.
2. **`apicalAbort` deletes living wood.** The takeover walks down up to 8 metamers and re-attaches
   there, orphaning everything above (compaction removes it) - not sympodial growth. Fix: take over
   at the TERMINAL metamer only (grown lateral → link move; lateral BUD only → promote and grow it
   into `main`; neither → the bud dies, never walk down). Gate: wood length and metamer count
   before == after the abort.
3. **Crown = a ball on a vase: 3 limbs (gate 5-9), reach 0.45 (gate 0.55).** ref10 wants ONE trunk
   to ~0.6 H with 5-7 heavy limbs at 50-80° from vertical, lowest near 0.3 H.
4. **pipeN 1.7 vs disused pipes.** With N=1.7 the pipe model leaves many terminal pipes contributing
   little; the radius field near the twig ends reads flatter than ref10's taper. Look at N by order
   or a per-pipe contribution floor - together with item 2 (lost wood also thins the pipe set).
