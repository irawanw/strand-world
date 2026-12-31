/* chrome-flags.mjs — THE single source of Chrome launch flags for every harness
 * that runs a real GPU: the WebGL set, the WebGPU set, and
 * nothing ad hoc. bench.mjs, gpu_segments.mjs, wg_probe.mjs (all on the 3060 box)
 * and tools/shots.mjs (interactive/CI shots) import from this file; a new flag goes
 * here, next to the rule that justifies it, never into one tool.
 *
 * Why one place: measured that ONE flag changes what the harness can see.
 * `--disable-vulkan-surface` is REQUIRED for hardware WebGPU (headless Ozone asks the
 * Vulkan loader for VK_EXT_headless_surface, which the NVIDIA ICD lacks; without the
 * flag Chrome fails `vkCreateInstance` with VK_ERROR_INCOMPATIBLE_DRIVER, never brings
 * Vulkan up, and Dawn only offers SwiftShader) - and it BREAKS WebGL2 timer queries
 * and `gl.finish` (2055 of 2055 queries dropped, gpuMs empty, the loop free-runs at
 * 625 "fps" on a 4 M-triangle scene). So the two backends cannot share a flag set,
 * and mixing them is how a row silently measures the wrong thing.
 *
 * The measurement rule that follows:
 * - WebGL rows: this flag set, GPU ms from EXT_disjoint_timer_query_webgl2.
 * - WebGPU rows: this flag set, GPU ms from WebGPU TIMESTAMP QUERIES only
 *   (three's `renderer.trackTimestamp`), never gl.finish / wall clock.
 * - Compare the two backends on GPU ms. Wall p50/p99 only inside one backend.
 *
 * How to change safely: keep `webgl` as the flags the shipped shots have always used
 * (a change there invalidates every bench/HISTORY row). The document the WebGPU set
 * comes from is developer.chrome.com/blog/supercharge-web-ai-testing (Chrome's own
 * headless-GPU recipe); if it changes, change it here and note the date. */

/** The ANGLE backend a row runs on. the user's DESKTOP Chrome
 * on this GPU runs ANGLE **OpenGL** (default flags, no `--use-angle`), while every
 * STRAND row has run `--use-angle=vulkan`. Two drivers for the same GLSL: LINEAR
 * filtering of float targets, `pow(neg)`/`normalize(0)`, and the CPU cost of a
 * per-draw uniform upload all differ, and the 11-02 desktop report (fps swinging
 * 15<->30 at a still camera with the GPU process at 100 % of one core, plus black
 * "broken TV" patches on the ocean) never reproduced on Vulkan. `gl` is Chrome's
 * "OpenGL" backend; `gl-egl` is EGL without a display, for a headless box. */
const ANGLE_BACKEND = {
  vulkan: ['--use-angle=vulkan', '--enable-features=Vulkan'],
  gl: ['--use-angle=gl'],
  'gl-egl': ['--use-angle=gl-egl']
};

/** Accurate renderer name/timings need the blocklist off on this box's shared GPU. */
const PROVEN_WEBGL = ['--ignore-gpu-blocklist'];

/** Chrome's documented headless WebGPU recipe. `--headless=new` is included even
 * though puppeteer passes its own: the documented set is what a reader can reproduce
 * by hand, and a duplicate identical switch costs nothing. */
const DOCUMENTED_WEBGPU = [
  '--headless=new',
  '--use-angle=vulkan',
  '--enable-features=Vulkan',
  '--disable-vulkan-surface',
  '--enable-unsafe-webgpu'
];

/** Flags that say nothing about GPU SELECTION; every harness passes them (headless
 * container hygiene, mute, DPI). The GPU-relevant WebGL set is exactly the proven
 * `--use-angle=vulkan --enable-features=Vulkan --ignore-gpu-blocklist` trio below. */
export const LAUNCH_COMMON = [
  '--no-sandbox',
  '--mute-audio',
  '--force-device-scale-factor=1'
];

/** Bench-only: uncapped rAF, so a frame-time sample is the frame and not the display.
 * Shot harnesses must NOT take these - a shot must look like the user's screen. */
export const UNCAPPED = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];

/** The WebGL SwiftShader fallback: only for the CPU path the shots use when no GPU is
 * free. Never combined with a hardware run (it would silently serve a soft adapter). */
export const SWIFTSHADER = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

/**
 * Launch args for one renderer backend.
 * @param {'webgl'|'webgpu'} backend
 * @param {{uncapped?: boolean, extra?: string[], angle?: 'vulkan'|'gl'|'gl-egl'}} [opts]
 *   `uncapped` for benches, `angle` to pick the ANGLE backend ( `gl` matches the
 *   user's desktop), `extra` for a documented one-off A/B (justify it at the call
 *   site). Default stays `vulkan`, so every existing bench/HISTORY row is unchanged.
 */
export function chromeArgs(backend, opts = {}) {
  const angle = ANGLE_BACKEND[opts.angle ?? 'vulkan'] ?? ANGLE_BACKEND.vulkan;
  const gpu = backend === 'webgpu' ? DOCUMENTED_WEBGPU : [...angle, ...PROVEN_WEBGL];
  return [...LAUNCH_COMMON, ...gpu, ...(opts.uncapped ? UNCAPPED : []), ...(opts.extra ?? [])];
}

/** True when the process can actually ask for hardware WebGPU (the shots server
 * serves over http://127.0.0.1, a secure context; an about: page has no navigator.gpu). */
export const WEBGPU_BACKEND = 'webgpu';
