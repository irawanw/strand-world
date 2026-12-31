# src/config/ground/

Realism-mode tuning for the GROUND material, one file per ground group, valued in real mode
and identical at 0 in live. `realism.ts` mounts these under `REAL_V1.ground`; a material asks
`realGroupArmed('<NAME>')` (`render/shared/realDefines.ts`) before it reads a value, so the
same number is switchable by `?rk=` and never reaches a live pixel.

| file | group | real kill arm | shader uniform |
| --- | --- | --- | --- |
| `floor.ts` | `ground.floor` (R3 CP3.2, the thatch floor under the sward) | `?rk=GROUND` | `uFloor` (vec2: thatchMix, floorAoK) in `ground/groundGrassFloor.glsl` |

Tests: `floor.test.ts` (the OFF arm is the identity, the uniform packing, and the guard the
`?rk=GROUND` arm needs). The ground's live tuning (splat rules, shade bands, hex tiling) is
`src/config/splat.ts`; the blade side is `src/config/grass/`.
