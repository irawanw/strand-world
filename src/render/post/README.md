# `src/render/post` - the frame's last pass (realism R1 CP1.10)

What lives here: the path that puts the scene on the canvas. With `?real=1` the world renders
into a half-float target and ONE composite pass applies exposure, ACES and sRGB; every other
page - every live URL - draws straight to the canvas under three's per-material ACES and never
builds a target. The arm is CPU-side (`postArmed()` = `realOn() && post.enabled && !?rk=POST`)
because the pass is a path through the frame, not a term inside a shader.

| file | what it is |
|---|---|
| `postSystem.ts` | the target (`WebGLRenderTarget`, `post.hdr` ? HalfFloat : UnsignedByte, `post.msaaSamples` samples, depth, no stencil, LinearFilter, `colorSpace` left NoColorSpace so the materials write LINEAR), the fullscreen quad + `RawShaderMaterial`, `beginScene()` (points the main draw at the target and follows `getDrawingBufferSize`), `composite(exposure)` (the canvas draw), `dispose()`. Also `postArmed()` and `POST_SEGMENT` (`r:post`). |
| `postSystem.test.ts` | `acesFilmicCpu` + `linearToSrgbCpu`, the CPU twin of `shaders/post/tonemap.glsl`, pinned at 0.18 / 1.0 / 8.0 to 1e-3 in both linear and 8-bit codes, plus grey-in-grey-out (which is what proves the column-major matrices were not transposed), monotonicity, `0 -> 0`, and the `postArmed` arm under `armReal`. |

The shaders are entries in `src/shaders/` (so `tools/glsl_check.mjs` compiles them, it does not
recurse into subfolders): `postFullscreen.vert.glsl` (the 2x2 quad, no matrices) and
`postComposite.frag.glsl` (sample, `acesFilmic`, `linearToSrgb`), which includes
`src/shaders/post/tonemap.glsl` - three r186's ACES matrices and fit, copied so the composite is
the same curve the materials apply today (MIT, credited in `THIRD_PARTY_NOTICES.md`).
`src/app/postDraw.ts` is the two-line fork in the frame: post path or old path, one timer
segment each.

Layout / data: one pixel of `sceneRT` is linear-scene RGBA16F. It is never sampled by anything
but the composite, and it is never encoded - encoding is the composite's job, twice is the
washed-out-frame bug. The canvas gets 8-bit sRGB, as always.

Budget: `r:post` is one full-screen textured quad; the gate is 0.6 ms at 1920x810 on a 3060.
Bloom (CP1.11) and grade (CP1.12) attach inside this pass, each with its own `rk=` name.
