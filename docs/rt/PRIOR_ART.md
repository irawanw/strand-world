# PRIOR ART — RT + DLSS-class reconstruction in the browser (R0a, 2026-11-19)

Research question: can we ray-trace a forest of impostor plants + do DLSS-class temporal
reconstruction in a browser game? What exists, what is MIT-licensed and reusable, and what
is genuinely novel? Search: GitHub / arXiv / three.js forum, 2026-11-19.

## 1. Software ray tracing in WebGPU — EXISTS, reuse the ideas
No browser exposes RT cores (plan §1). But compute-shader BVH tracing is well proven:
- **JamesRandall/webgpu-doom-pathtracer** — real-time WebGPU compute path tracer, BVH traversal,
  teaching scenes. https://github.com/JamesRandall/webgpu-doom-pathtracer and the write-up
  https://jamesdrandall.com/posts/building-a-real-time-path-tracer-in-webgpu (the ~330 M rays/s
  data point the plan cites comes from this class of work).
- **pissang/mutracer** — WebGPU physically based path tracer for the web, CPU-built BVH,
  OpenPBR, denoiser. https://github.com/pissang/mutracer , paper arXiv:2407.19977.
- **gnikoloff/webgpu-raytracer** — realtime WebGPU compute path tracing.
  https://github.com/gnikoloff/webgpu-raytracer
- **windingwind/web-falcor** — Falcor port; explicitly "WebGPU has no RT API, so RtPrograms become
  compute kernels that trace with SceneRayQuery on a **software BVH**." Exactly our R1–R4 model.
  https://github.com/windingwind/web-falcor
- **three-mesh-bvh** has a WebGPU compute path-tracing example (plan §1, already noted).
- **dannyaRideShotgun/PathTracer** — PBR WebGPU path tracer, WebGL2 fallback, TinyBVH.

**Conclusion:** software BVH traversal in a compute shader is solved prior art. Our R1–R4 is an
implementation of known techniques, not novel. The impostor march + stochastic frame/coverage
choice (impostor.rint) is the SmartImposter-specific part we port line-by-line.

## 2. Temporal upscaling / "DLSS in the browser" — EXISTS and MIT-reusable (BIG find)
- **@pmndrs/upscaler (pmndrs/upscaler)** — MIT. Temporal upscaler for the web: FSR1 spatial
  (EASU/RCAS) + FSR2/3-style TEMPORAL upscaling, **hand-written WGSL compute passes on the
  renderer's GPUDevice**. Three.js `WebGPURenderer` **r186+** adapter (we are on r186), plus a
  raw-WebGPU core (`@pmndrs/upscaler/core`) and experimental Babylon/pixi adapters.
  https://github.com/pmndrs/upscaler , npm `@pmndrs/upscaler`.
  - One-line three integration: `pipeline.outputNode = upscaleScene(scene, camera, { quality })`;
    it renders the scene in-graph at reduced res so the sub-pixel jitter lands on it, handles
    jitter/velocity/MR/disocclusion/reactive masks/RCAS, publishes temporal guides.
  - Feature-complete and **GPU-verified**; A/B benchmarked against source FSR 3.1.5; stays
    linear/HDR (matches our T33: must run before tonemap/UI).
  - License MIT (Dennis Smolek 2026); EASU/RCAS derive from AMD FidelityFX, also MIT.
  - **Deliberately not doing frame gen** (swapchain pacing unavailable in browsers) — fine, we
    don't need it.
  - Implication: **R5/R7 reconstruction can be adopted as a dependency**, not hand-ported.
    Risks to check: its jitter/velocity contract for OUR hybrid main pass (raster + traced
    composite), and that `upscaleScene` renders the scene in-graph — our traced pass is a compute
    pass writing the same colour target, so we may need the imperative `Upscaler` / core adapter
    with our own colour+depth+velocity inputs instead of the one-line node. Verify at R5.
- **pmndrs/denoiser** — sibling spec, FSR1 spatial + FSR2/3 temporal as WGSL passes on three's
  device with a composable TSL node. https://github.com/pmndrs/denoiser
- **MONZikWasTaken/Framegen** — real-time neural FRAME INTERPOLATION in-browser, hand-written
  WGSL runtime, 2.9 MB model, 3–4 ms/frame on any `<video>`. Not supersampling but proves a
  small neural net runs in-browser at real-time cost (relevant to R7).
  https://github.com/MONZikWasTaken/Framegen
- **WebSR (sb2702/websr)** — WGSL CNNs, real-time on video, spatial only (plan §1).
- **onnxruntime-web on WebGPU** — inference backend option (plan §1).
- **timmh/neural-supersampling** — open re-implementation of Xiao 2020.
  https://github.com/timmh/neural-supersampling

## 3. Neural supersampling papers (plan §1 reading list)
- Xiao et al. 2020, "Neural Supersampling for Real-time Rendering" — colour+depth+motion vectors,
  low-res frames → high-fidelity. https://www.cs.jhu.edu/~misha/ReadingSeminar/Papers/Xiao20.pdf
- "Low-latency Space-time Supersampling" arXiv:2312.10890
- "Neural Super-Resolution with Radiance Demodulation" arXiv:2308.06699
- ReFrame arXiv:2506.13814 — layer caching for cheaper inference.
- "Neural Super-Resolution in Real-Time Rendering Using Auxiliary Feature Enhancement" — learning-based
  temporal supersampling.

## 4. Novelty check (do not overclaim, plan §1)
Browser path tracers and an unclear "DLSS 5 in browser" demo already exist. What appears new here:
a **real-time, game-integrated hybrid renderer** that software-ray-traces a forest of millions of
impostor plants in WebGPU, plus a temporal/neural upscaler/denoiser, inside a real browser game.
R0 adapter+boot data (docs/rt/) is the platform evidence. Do NOT claim "first" until R1 throughput
and an updated GitHub/arXiv search confirm no shipped equivalent.

## 5. Decisions for the planner
- **Reuse, don't hand-port, the reconstruction:** evaluate `@pmndrs/upscaler` at R5 (MIT, r186,
  raw core). Biggest risk is wiring our hybrid (raster+traced composite) colour/depth/velocity into
  its contract; the imperative `Upscaler`/core path is the fallback.
- **RT traversal is known art** (§1): R1–R4 is implementation of established compute-BVH tracing;
  the SmartImposter stochastic march is the only bespoke shader.
- **The TSL terrain error found in R0(c)** (docs/rt/webgpu_boot_notes.md) must be fixed before any
  WebGPU in-game work (R4): today `?gpu=webgpu` renders a near-empty reduced scene.
