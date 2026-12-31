# RT atlas data contract (R2) — measured from our bake, 2026-11-19

Our `bakePackAtlas.ts` is a faithful port of SmartImposter `bake.rgen` (PR1). No new bake is
needed — the existing `.albedo.png` / `.normal.png` pack atlases carry exactly what the march
needs. This records the exact encoding so the WGSL march and the bake cannot drift.

Per texel `(gx*cell, (grid-1-gy)*cell)` (PNG row 0 = GL gy = grid-1):
- **Map A (`albedo.png`)**: `.rgb` = UNLIT albedo, PREMULTIPLIED by MSAA coverage C; `.a` = C.
  Baked linear (not sqrt) — un-premultiply at runtime is `rgb / max(a, 0.02)` (see
  `impostorRaster.ts` for why sqrt breaks minified colour).
- **Map B (`normal.png`)**: `.rg` = object-space octahedral normal × 0.5+0.5 (folded hemisphere,
  flipped toward the frame camera at bake); `.b` = frame depth = `1.05 - t/R` where t = distance
  from the ortho eye at 1.05R along frameDir f, R = bake radius; `.a` = coverage C.
- **Depth decode — TWO conventions, do not mix them** (R2 rung-b lesson):
  - **Our bake (8-bit PNG)**: `.b = clamp(1.05 - t/R, 0, 1)`, then MSAA resolves it PREMULTIPLIED
    by coverage C (same as albedo). To recover frame-space z: `z = b / max(a, 0.02)`. **Do NOT
    apply `*2-1`** — that would turn a front surface z≈+1 into z≈-1 and the march hits the box
    back (measured: t=64.9 instead of t≈58.7 at 60 m). `impostorRaster.ts` uses exactly this
    raw-`nd.b/C` decode; keep it in sync.
  - **Reference `bcenc.comp` mode 2** repacks rgba16f `z∈[-1,1]` into BC5 as `z*0.5+0.5`
    (un-premultiplied), so `impostor.rint:solid` decodes `b*2-1`. Our atlas is NOT this repack.
  - A texel is solid when `C > 0.02 && s.z <= z - bias && (thick<=0 || s.z >= z - thick)`.
    `SHELL = LAYER = 0.12` (units of R). Frame-space point `S(t) = A + B*t`,
    `A = (dot(q0,r)*0.5/R+0.5, dot(q0,u)*0.5/R+0.5, dot(q0,f)/R)`,
    `B = (dot(d,r)*0.5/R, dot(d,u)*0.5/R, dot(d,f)/R)`, `q0 = o - centre`.
- **Frame direction**: `frameDir(cell,N) = hemiOctDecode(cell/(N-1))`; `frameBasis(f,r,u)` with
  up=(0,1,0) (or (0,0,-1) when |f.y|>0.999). `common.wgsl` in rtlab already ports these.
- **Coverage-weighted mips** (`mip.comp`): `rgb = Σ(rgb·a)/Σa`, `a = mean(a)`, depth weighted
  by C too. Our runtime unpacks by `1/max(C,0.02)` per sample (single-sample framebuffer), so a
  stochastic threshold `thr = mix(0.03,0.97,rnd)` decides one keep per crossing.
- **Grid/res**: oak N=8 / 320px, grass N=6 / 128px, flower/bush N=8 / 64px (manifest).
- **Variant table** `Imp { centerR, bmin, bmax, gridResMips, lodScaleCull }` — centre = bbox
  centre (oak) or `(0, R*0.9, 0)` (patch), R = meta.radius (1.55m grass) or height*0.6 (tree).

**Playbook §5.5 Bug 2 resolution**: the playbook says to change the bake to `z*0.5+0.5`. We did NOT
change it: that would break the shipped `impostorRaster.ts` (which decodes raw `nd.b/C`) and require
re-baking every gitignored pack PNG. Instead the lab march un-premultiplies (`b/a`) to match the
existing bake; production decoding is untouched. This is the "resolve Bug 2 in the lab" option from
the earlier design decision. A single-sample lab uses `thr=0.05`; rung d randomises thr and frame
pick and accumulates 64 frames, which stands in for the reference's 4× MSAA + TAA.
