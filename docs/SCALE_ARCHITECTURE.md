# STRAND architecture for 1000 kinds (planner, 2026-11-14)

**Status: a PROPOSAL for the user's approval. Nothing here is started. No code changes until the user says go.**

**Updated 11-14 with the user's answers:** no cards, the "ship over the horizon" rule, realism set aside, ready-made libraries. See sections 4.5-4.7 and 7.

## 0. What the user asked (the only requirements)

- 11-14: "if we add 100 kind of vegetation, 100 kind grass, 100 kind of rock... this codebase will be falling really hard"
- 11-14: "remember we will have 1000 kind of vegetation, grass, tree, bush, flower, animal, 1000 kind of particle system fog, dust, dandelion, bees, animal, fire, lighning, etc.. think of the real world of realism"
- 11-14: "if I ask you and executor to fix some issue and 2-3x it fail and even intoruduce new bug in other place then your architecture is falling again"
- 11-14: "can you do research to support your plan rather you invent yourself"
- 11-14: "I don't want to continue this unless path of code is structured correctly"
- Standing rules (earlier):
  - no sudden pop (11-03);
  - composition is data (11-08);
  - normal mode byte-identical (golden 0.000 %);
  - every change traces to a user request, and extras are proposals.

Every mechanism below gives its source (section 2). Section 7 lists what is still the user's choice.

## 1. How we will know the architecture works (tests, not opinions)

The user's rule "2-3x fail, new bug elsewhere = architecture failing" becomes five checks. Each is a script that runs before every deploy.

| # | check | how it is measured | today |
|---|---|---|---|
| A1 | Adding a kind touches no code | add a test kind (one rock, one flower, one grass) as data plus assets; `git diff --stat` shows 0 `.ts`/`.glsl` files | a new flower = about 6 new files, a new tree kind = 3 files plus stream rules |
| A2 | Every distance has one owner | ratchet test: no distance literal and no `ringsFor` copy outside `src/lod/` | 19 copies plus shader literals (LOD_AUDIT 0) |
| A3 | A fix in one family cannot change another family | per-family golden: kill one family and the others' pixels are identical; normal mode 0.000 % | none |
| A4 | Each instance changes form at most once on a straight walk | `tools/lod_probe.mjs` on the user's route (`cam=-2112.5,-4085.9,171.4,3.07,-0.1075`), extended to grass, flowers and effects | 30 changes on one far tree, 2-8 on mid trees, rocks and bushes (measured 11-14) |
| A5 | Cost does not grow with the number of kinds, only with what is on screen | walk and fly fps on the 3060 with 10 kinds vs 200 synthetic kinds at the same density | never measured |

## 2. What the research says

Primary sources are official docs or the speaker's own slides. Secondary sources are write-ups of a talk and are marked.

| source | what it shows (quoted or close) | what we take from it |
|---|---|---|
| **Horizon Zero Dawn, GDC 2017, van Muijden (primary slides, read in full)** | Design goals: "Data driven, Deterministic, Locally stable". "Ecotopes determine: asset types, asset distribution, colorization, weather, effects, sound, wildlife". World data is about 30 2D maps (placement, variance, erosion, topo, ecotope) at 0.5-2 m. One layer pipeline runs for each layer: DENSITYMAP → GENERATE → PLACEMENT. Results: "500+ asset types, 100.000+ objects in scene, ~250µs avg busy load on GPU". "Nature assets created by 3 people, Ecotopes made by 1 person" | Kinds and ecotopes (our habitat compositions) are **data**. **One** placement pipeline runs the same way for every layer. A new kind is new data, never new code. |
| **Unreal Foliage Type (official)** | Per type: "Start Cull Distance … begin to fade out using a PerInstanceFadeAmount", End Cull Distance, and the type "should be affected by the Engine Scalability system" | Distances live in a per-kind data row. The fade is **per instance**. One global quality scale is applied on top. |
| **Unreal Significance Manager (official)** | One central manager. Objects register a significance function, and the manager ranks them every frame and enforces per-category budgets. "does not actually improve performance" by itself: it only **decides**, and the objects react. | **One** decider (`src/lod/`). Families only carry out its decisions; they never decide on their own. |
| **Unreal Niagara Effect Types (official)** | "configure a variety of settings once, then apply them across a collection of Niagara systems". Budget scaling: "Max Distance Scale by Global Budget Use: reduces the cull distance as budget use increases". Instance caps are shared per type, and a significance handler picks what is culled. | 1000 particle effects share a few **effect types**. Over budget = **distance shrinks**. This is the source for "caps become distances" (LOD_AUDIT target). |
| **Unreal Mass Entity (official)** | MassLOD gives a significance from "0.0f (High) up to 3.0f (Off)" that feeds Representation LOD and Simulation LOD separately. Representation choices: high-res actor, low-res actor, instanced mesh (vertex-animated), or none. Actors are pooled. | Animals: one agent pipeline. Each kind gives its representations, from a near skinned mesh down to none. **Simulation detail** also drops with distance, not only looks. |
| **Unreal Animation Budget Allocator (official)** | Throttles skeletal-mesh tick by significance to stay inside a ms budget | Animal and particle simulation get a fixed ms budget, shared by significance |
| **Godot visibility ranges (official)** | Begin/End plus margins. Margins give hysteresis, which "prevents situations where LOD levels are switched back and forth quickly". Fade modes: instant, alpha self, dependencies (HLOD). | Every LOD edge has a **hysteresis margin**, so a form cannot flip back (the measured card→mesh→card). |
| **Unity LODGroup (official)** | Cross-fade "Animate Cross-fading … a single transition time for all LODs, which occurs after the LOD threshold is reached" (time-based), or a distance-width zone | A transition is **started once and plays over time**. It does not re-evaluate each frame with the distance. This, plus hysteresis, means one change per instance. |
| **SpeedTree LOD docs (official)** | LOD is "tuned in the SpeedTree Modeler on a per-tree basis". "No smooth transition algorithm is available when switching between meshes". Smooth LOD keeps normals, UVs and AO equal between LODs to limit pops. | LOD forms are **assets made per species** (authored or baked), not invented in engine code. Smoothness comes from matched assets plus the transition. |
| **Ghost of Tsushima grass, GDC 2021, Wohllaib (secondary write-ups only)** | Blade LODs of 15 and 7 vertices. The high blade interpolates its geometry toward the low shape before the switch. Far away: fewer blades, made wider. | Grass: **one** blade system. Distance changes the blade by **morph and count on one curve**, not by 5 independent deciders (LOD_AUDIT 2: five answers today). |
| **GPU-driven pipelines, AC Unity, SIGGRAPH 2015, Haar/Aaltonen (slides; numbers from secondary summaries)** | Many different meshes rendered through one batched path. Reported 10x more instances and 1-2 orders of magnitude fewer draw calls. | One renderer per family draws all kinds of that family. Draw calls must not grow with the number of kinds. |
| **three.js BatchedMesh (official docs)** | "render a large number of objects with the same material but with different geometries" in one draw. `setGeometryIdAt(instance, geometry)` changes one instance's geometry. Per-object frustum culling. All geometries must share one attribute layout. | WebGL2 tool for "one draw, many kinds" and for a per-instance LOD swap. The layout rule is a constraint on assets (one vertex format per family). |
| **three.quarks (library docs)** | One `BatchedRenderer` per scene. Systems that share a render pipeline merge into one batch. Effects load from JSON. | Effects family: effects as JSON data, batched by shared material. To evaluate: use the library or copy the pattern (section 7). |

## 3. Why today's code cannot scale (evidence from this repo, HEAD 806f3a0)

| problem | evidence | research rule broken |
|---|---|---|
| A kind is code, not data | **Flowers:** 10 per-species shader files (`forbHead{,Dandelion,Poppy,Yarrow}`, `forbCaps`), 9 per-species geometry/material files, 6 `forbNearHead*` configs; 34 `.ts` files name a species. **Trees, palms, bushes, rocks:** 11 `*System`/`*Material`/`*Assets` files. **Grass:** 4 hand-written kind files. | HZD: data driven; Foliage Type |
| Many deciders per distance | 11 deciders for trees, 14 for grass, 7 for flowers, about 22 for ground (LOD_AUDIT 1-4). CPU decides at rebuild from an old camera; GPU decides every frame with different edges. | Significance Manager: one decider |
| Caps cut cells | `cellPlanner` drops "the farthest cells" every rebuild, so the cut edge moves (30 changes on one tree) | Niagara: budget shrinks distance |
| No hysteresis, no once-only transition | per-frame distance → coin/dither, so moving back and forth flips the form | Godot margins, Unity timed cross-fade |
| Realism is branches in code | `realOn()` in 26 files across render, config, world and workers | Unreal: quality as scalability data on top of one path (proposal, section 7) |
| Families reach into each other | grass "stand-in" painted by the ground shader, flowers mask grass (`forbMask`), ground fades tied to grass | Mass/Niagara: a family owns its own representation |

Size today: 486 `.ts`, 146 `.glsl`, about 89.6k lines (measured, `wc`).

## 4. Target architecture

### 4.1 Five layers; each one only reads the layer above it

```
 WORLD DATA   2D maps: height, moisture, slope, habitat/ecotope masks, roads, water   (exists: world/height, world/materials, world/habitat)
     |
 CATALOG      one entry per KIND (data files, no code): family, assets per representation,
     |        placement rule, size range, look params, LOD profile id, sim/effect profile id
     |
 ECOTOPES     habitat compositions (data, exists since G13): which kinds, weights, colour variance
     |        -> later also weather/effects/sound/wildlife, as in HZD
     |
 LOD OWNER    src/lod/: the ONLY code that knows a distance. Per instance or cluster: which
     |        representation, when its transition started, budget scale. GPU only plays it.
     |
 FAMILIES     a FIXED, small set of renderers. Each draws ALL kinds of its family with ONE
              placement path, ONE renderer, ONE shader set, kind = parameters
```

### 4.2 The families (code; only a new family adds code)

| family | kinds it holds (the user's list) | representations (from the catalog) | research basis |
|---|---|---|---|
| **Props** | trees, palms, bushes, rocks, logs, stumps | the same mesh, simplified only where the error is under 1 px; leaves by the horizon rule (4.5); trees stay visible across the view range | Foliage Type, SpeedTree, BatchedMesh |
| **Blades** | all grasses, sedges, moss, turf | the same blade, thinned per instance; leaves by the horizon rule; the ground carries the measured mean colour | Ghost of Tsushima (secondary) |
| **Plants** | flowers, forbs, ferns, small herbs | the same 3D model at every distance (no cards, user 11-14); leaves by the horizon rule | HZD layers |
| **Agents** | animals, birds, bees, fish | skinned near → vertex-animated instanced → horizon rule; sim LOD separate; no cards | Mass Entity, Anim Budget Allocator |
| **Effects** | fog wisps, dust, pollen, dandelion seeds, fire, lightning, rain | effect type: max count, cull distance, budget scale | Niagara Effect Types, three.quarks |
| **Ground** | terrain material layers (grass floor, rock, sand, moss) | texture layers, one distance table | (today's terrain stays; its fades move to the LOD owner) |

The six families are an engineering split by **how a thing is drawn**, not by species. 1000 tree species are 1000 catalog rows in **Props**.

### 4.3 The LOD owner (`src/lod/`): one decision, played once

1. **Profile table (data).** Each catalog kind points to a profile.
   - A profile is a list of representations, each with a far edge in metres, plus a hysteresis margin, a transition type and a transition time.
   - Many kinds share one profile; this is the Niagara effect-type idea.
2. **Decide (CPU, per frame, from the current camera only).** For each instance or cluster:
   - compute distance;
   - the representation changes only when the distance crosses an edge plus the margin (Godot);
   - a change stamps `start time + from + to` into the instance record.
3. **Play (GPU).** The shader reads `from, to, start` and runs the transition over the profile's time (Unity animate cross-fade); the leaving transition is the horizon rule (4.5). It never re-decides from its own distance. This removes the CPU-vs-GPU fight that the probe measured.
4. **Budget.** When a family is over its instance or ms budget, the owner scales that family's edges in smoothly (Niagara distance scale by budget use). Nothing ever drops "the farthest cells".
5. **Quality.** One global scale on all edges is the user's quality slider (Foliage Type scalability).
6. **Probe.** `lod_probe` reads the owner's records directly, so check A4 works for every family, not only trees.

### 4.4 Guardrails that stop "fix one, break another" (enforced by tests, run before deploy)

- **Import boundaries:**
  - a family may import `lod/`, `catalog/` and `world/`, never another family;
  - shaders include only their family's chunks and `lib/`.
- **Ratchets that fail the build:**
  - a distance literal outside `lod/`;
  - a species name outside catalog data;
  - `realOn()` outside the quality overlay (if Q3 = yes).
- **One owner per behaviour:** each family README lists what it owns. A bug report → the probe or golden names the owner → the fix touches that owner only. A fix that needs two owners is a design change and goes to the user first (the improvisation rule).
- **Gates per commit:**
  - A3 per-family golden;
  - normal mode 0.000 %;
  - A4 probe on the user's route;
  - walk and fly fps on the 3060.
  - Then deploy to /preview and the user reviews.

### 4.5 How things appear and disappear: the "horizon rule" (user 11-14)

**User 11-14:**
- "flat card is not working we have try many time.. tree, flower, grass (those flying dashed stupid idea) so need to find a new way";
- "in real world how ship in distance appear from under horizon use that idea combine with fade, ditter, etc";
- "drastically change shape probably wont work".

**What the research supports:**
- **Real curvature is too small at our range** (computed: drop = d²/2R). It is 0.08 m at 1 km and 0.31 m at 2 km. Earth curvature alone hides nothing in STRAND's view, so the rule has to be a deliberate effect that follows the ship idea, not physics.
- **Sinking into the ground has been done.** An Unreal developer lowered each grass blade into the ground by its per-instance fade value (forum, single-developer evidence). Two drawbacks were reported: on steep slopes it looked like grass "sprouting", and a bright yellow flower did not hide well. The haze in R3 below answers the bright flower.
- **Why real distant things are not seen one by one: contrast, not shape.** Haze adds sky light on top of an object's own light, so its contrast drops and its colour moves toward the air (aerial perspective, Wikipedia).
- **A detail change is invisible below 1 pixel of error.** Nanite swaps to a coarser cluster only if the visual error stays under 1 pixel (Karis, SIGGRAPH 2021, via zeux and Wihlidal). The shape on screen does not change; only invisible detail goes.
- **A ground of the same colour reads as more of the field.** A forum report: matching the ground colour to the distant grass makes the field read as endless grass, with no extra LOD levels.

**The rule (proposal):**
- **R1, one shape.** A kind keeps its shape at every distance where it can be seen: no cards and no swap to a different form.
  - Lower-detail versions are generated from the same mesh by meshoptimizer.
  - A lower version is used only where its error on screen is under 1 pixel.
- **R2, leave like a ship.** At its far edge an instance sinks straight down into the ground over a short band: its base goes first, its top last, and its shape never changes.
  - Each instance has its own start inside the band, from its integer coin, so the field thins without a visible line.
  - The coin decides only WHEN each instance goes, never per pixel. There is no screen door.
- **R3, haze first.** Before and while it sinks, the instance's contrast fades toward the aerial-perspective colour of its distance. By the time it goes under, it is already close to its surroundings.
- **R4, the ground keeps the field.** Where a field has sunk, the ground shows that field's **measured** mean colour (from the assets, not tuned by eye).
  - It is checked against the live version on the u1fly/u2dash/u3crisp cams.
  - Purpose: avoid repeating the 11-14 "darker far terrain".
- **R5, trees do not sink in the view range.** Real trees on a ridge stay visible for kilometres. Trees use R1 plus R3 only, and their cost is measured in P1.
  - If the measured cost is too high at the far end, the options go to the user. No impostor or card goes in without asking.

**Risk, to be tested before anything is adopted.** Seen from the air (u1fly, u2dash), a sinking field might read as shrinking. So the horizon rule starts as a **proof of concept on one flower and one rock**, behind a URL flag, on /preview, judged by the user walking and flying. Only after a user OK does it become the leaving transition of every family.

### 4.6 Libraries (user 11-14: "ready made library that have good reputation")

Reputation was measured on GitHub on 11-14 (stars, last push, license).

| need | library | measured 11-14 | use |
|---|---|---|---|
| base renderer, many meshes in one draw | **three.js** `BatchedMesh` / `InstancedMesh` | 118k stars, pushed 11-14, MIT | Props, Plants, Agents draw path |
| per-instance LOD + culling for instances | **@three.ez/instanced-mesh** (InstancedMesh2) | 486 stars, pushed 10-06, MIT | candidate; smaller project, so a P0 spike compares it against plain three.js before we rely on it |
| same-shape lower detail (R1) | **meshoptimizer / gltfpack** (zeux) | 8.9k stars, pushed 10-14, MIT | offline asset step: makes each kind's LOD chain from its own mesh |
| culling / raycast acceleration | **three-mesh-bvh** (gkjohnson) | 3.6k stars, pushed 11-13, MIT | if Props/Agents need BVH culling |
| particle effects | **three.quarks** | 1.2k stars, pushed 05-21, MIT | Effects family: effects as JSON, one `BatchedRenderer` |

Rule:
- A library is added only in the phase that needs it, with a P0-style spike: does it run on the 3060, and at what fps?
- Each library sits behind our family interface, so it can be swapped without touching the catalog or `lod/`.

### 4.7 Realism set aside (user 11-14)

**User 11-14:** "lets step asside for realism first, realism it should not add more complexity … its basically just switch the detail to below level, if you add another code on top of it then it will be disastrous again".

- The migration targets the normal page. No new realism code is written.
- Realism becomes **values only**: a detail preset in the same `lod/` profile and catalog tables. There is no realism code path.
- The new families contain **zero** `realOn()`.
- The existing `realOn()` branches (26 files) are not extended.
  - When a family is migrated, a realism branch that is only a number becomes a preset value.
  - Any other realism branch is listed for the user, not ported.
- Ratchet: the `realOn()` count may only go down.

## 5. Migration (one family at a time; each phase shippable and reviewable)

Each phase is one or more executor briefs with code hints, a clock and the gates in 4.4. Normal mode stays byte-identical throughout. Phase sizes are not estimated yet, because they depend on Q1-Q4.

| phase | what changes | done when |
|---|---|---|
| **P0 guardrails** | Ratchet tests in report mode (count today's violations, including `realOn()`). Extend `lod_probe` to grass, flowers and terrain fades. Record the baseline on the user's route plus u1fly/u2dash/u3crisp. Library spike: InstancedMesh2 vs plain three.js on the 3060. | numbers recorded; nothing visible changes |
| **P0.5 horizon-rule POC** | R1-R4 (4.5) on one flower and one rock, behind a URL flag | user walks and flies it on /preview and says yes or no |
| **P1 LOD owner for Props** | `src/lod/` with profiles. Trees, palms, bushes and rocks use it: deciders #2-#5 and #7 (LOD_AUDIT 1) are replaced by one decision; the cap becomes a distance scale. | A4 ≤ 1 change per instance on the user's route; fly fps not lower; user OK |
| **P2 Props catalog** | The 4 systems, 4 materials and 4 asset files become one Props family plus catalog rows | A1: add a new rock kind with 0 code files |
| **P3 Plants** | Per-species flower shaders become one parameterised shader plus head models (same 3D model at every distance); the near/far head swap and the cards are removed; leaving = horizon rule | A1 for a new flower; A4 on walking |
| **P4 Blades** | grass, moss, turf and near become one blade family; the five density answers become one curve owned by `lod/` | A4 on the u2dash fly; user crisp/dashed review against live |
| **P5 Ground fades** | about 22 ground and shell distance fades move into `lod/` numbers | A2 ratchet at 0 |
| **P6 Effects (new)** | Effect types plus budget; first kinds from the user's list: dust, pollen, dandelion seeds | A1 for a new effect; A5 |
| **P7 Agents (new)** | Significance → representation plus sim LOD; first kind: bees or birds (user's pick) | A1, A5 |

The open fixes go into the phase that owns them, not before it, so they are not fixed twice:
- flower pop → P3;
- dashed/crisp grass → P4;
- tree and rock pops → P1;
- dark far terrain → P5.

## 6. What this plan does NOT do

- No new look and no new realism features. It only moves today's look onto the new structure, then the user's open fixes.
- No numbers invented. The edges, margins and transition times start as today's values. Changes are proposed with a probe result and a /preview build.

## 7. User decisions 11-14 and what is still open

| # | question | user's answer 11-14 | where it went |
|---|---|---|---|
| 1 | flowers: 3D everywhere or cards | "flat card is not working … need to find a new way", ship-over-horizon idea | 4.5 horizon rule; P0.5 POC; P3 |
| 2 | transition look | "same with 1"; "drastically change shape probably wont work" | 4.5 R1-R3 (one shape, sink, haze), no screen door |
| 3 | realism | "step asside … just switch the detail … no code on top" | 4.7 |
| 4 | libraries | "ready made library that have good reputation" | 4.6 |
| 5 | order | open | proposal: P0 → P0.5 POC → P1 |

## Sources

- Horizon Zero Dawn, van Muijden, GDC 2017 slides: https://www.guerrilla-games.com/media/News/Files/GDC2017_VanMuijden_GPUBasedProceduralPlacementInHorizonZeroDawn.pdf
- Unreal Open World Tools / Foliage Type property reference: https://dev.epicgames.com/documentation/unreal-engine/open-world-tools-property-reference-in-unreal-engine
- Unreal Significance Manager: https://dev.epicgames.com/documentation/en-us/unreal-engine/significance-manager-in-unreal-engine
- Niagara performance budgeting with Effect Types: https://dev.epicgames.com/documentation/en-us/unreal-engine/performance-budgeting-using-effect-types-in-niagara-for-unreal-engine
- Niagara Effect Type / significance handler API: https://docs.unrealengine.com/4.27/API/Plugins/Niagara/UNiagaraSignificanceHandler/index.html
- Unreal Mass Gameplay overview: https://dev.epicgames.com/documentation/en-us/unreal-engine/overview-of-mass-gameplay-in-unreal-engine
- Unreal Animation Budget Allocator: https://docs.unrealengine.com/4.27/AnimatingObjects/SkeletalMeshAnimation/AnimationBudgetAllocator
- Unreal PCG Biome Core (data-asset biomes): https://dev.epicgames.com/documentation/en-us/unreal-engine/procedural-content-generation-pcg-biome-core-and-sample-plugins-overview-guide-in-unreal-engine
- Godot visibility ranges (HLOD, hysteresis): https://docs.godotengine.org/en/latest/tutorials/3d/visibility_ranges.html
- Unity LOD Group (cross-fade): https://docs.unity3d.com/6000.1/Documentation/Manual/class-LODGroup.html
- SpeedTree LOD: https://docs.speedtree.com/doku.php?id=lod
- Ghost of Tsushima grass (GDC 2021, Vault page; LOD details from secondary write-ups): https://gdcvault.com/play/1027214/ , https://github.com/2Retr0/GodotGrass
- GPU-Driven Rendering Pipelines, SIGGRAPH 2015: https://advances.realtimerendering.com/s2015/aaltonenhaar_siggraph2015_combined_final_footer_220dpi.pdf
- three.js BatchedMesh: https://threejs.org/docs/pages/BatchedMesh.html
- three.quarks: https://www.npmjs.com/package/three.quarks
- Sinking grass into the ground with the per-instance fade (UE forum, single developer): https://forums.unrealengine.com/t/how-do-you-fade-foliage-out-when-culling-in-the-distance/14364
- Ground colour matching distant grass (Unity discussion): https://discussions.unity.com/t/the-great-grass-dilemma/770055
- Aerial perspective, contrast and veiling luminance: https://en.wikipedia.org/wiki/Aerial_perspective
- Nanite, under-1-pixel error rule: https://advances.realtimerendering.com/s2021/Karis_Nanite_SIGGRAPH_Advances_2021_final.pdf , https://zeux.io/2025/09/30/billions-of-triangles-in-minutes/
- meshoptimizer / gltfpack: https://github.com/zeux/meshoptimizer
- @three.ez/instanced-mesh: https://github.com/agargaro/instanced-mesh
- three-mesh-bvh: https://github.com/gkjohnson/three-mesh-bvh
- Repo evidence: `docs/LOD_AUDIT.md`, `tools/lod_probe.mjs` (measured 11-14 on the user's route)
