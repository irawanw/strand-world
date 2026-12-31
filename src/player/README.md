# src/player

First-person rig (P1.6). Height comes from `world/height` via `ground.ts` —
never recomputed or cached across frames here.

| Module | Role |
|---|---|
| `ground.ts` | `Ground` interface + `HeightGround` (main-thread H, central-difference gradient) |
| `rig.ts` | pure deterministic sim: walk/run/jump/slide/head-bob + fly mode (unit-tested in Node) |
| `player.ts` | System: DOM input → rig → camera; `scripted` timeline for `walk_path` shots |

Tests: `rig.test.ts` — the P1.6 acceptance test (cannot walk up 45°, slides
instead), slope slowdown, ledge fall, jump arc, bob bounds, determinism, and the
world-edge clamp (walk and fly both stop 200 m inside the 16 km bounds).

Invariants: `rig.pos.y` is the eye height; the camera reads
`pos.y + rig.bobOffset`. Yaw convention matches App poses (0 faces -Z).
XZ is clamped to `worldSizeM/2 − WORLD_EDGE_MARGIN_M` inside the rig, so no
caller can put the player on the floating edge cliff. Live telemetry
(`slopeDeg`, `speedMps`, `grounded`) sits on the rig and is published to
`App.params.player` by `player.ts`.
All sim rules live in `rig.ts`; `player.ts` must stay input plumbing so the
rules remain testable without a browser. `F` toggles fly, `Space` jumps (or stands up), `C` toggles crouch (0.85 m eye),
`Z` toggles creep (0.12 m eye, the near plane follows the eye). In fly mode `C` still means down.

`?crouch=1` (docs/realism/R0_baseline.md CP0.4) starts the page crouched: the rig's stance is
crouch, and a pose camera whose eye lies between the two stances is lowered to `crouchEyeM` so a
macro plate is shot as `?cam=...&crouch=1`. `player.ts` also writes `U.uRealMacro` - the eye
height above the ground eased into 0..1 by `macroTarget` (pinned in `macro.test.ts`) - every
frame INCLUDING on a still pose, because a macro plate has no engaged player and the harness
reads `__STRAND.info().macro`. That is the one realism value the player owns, it is not a sim
rule, and no shader reads it until R3/R9 compile a term behind its define.
