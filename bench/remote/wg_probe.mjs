/* wg_probe.mjs — runs ON the 3060 box (~/strand-bench), driven by
 * tools/wg_probe_remote.mjs over ssh. Purpose: prove that HEADLESS Chrome 144
 * exposes a REAL WebGPU adapter (RTX 3060 through Vulkan) and report what the
 * device can do - the feature set decides which WG steps are possible
 * (timestamp-query = GPU ms, indirect-first-instance = Nanite-style draws,
 * subgroups = compute).
 *
 * Two traps are encoded here:
 * 1. `navigator.gpu` is SecureContext-gated: an about:blank page has NO `navigator.gpu`
 *    at all, so the probe must serve a page over http://127.0.0.1 first.
 * 2. In headless Ozone Chrome asks the Vulkan loader for `VK_EXT_headless_surface`
 *    (a Mesa-only extension). The NVIDIA ICD does not have it, `vkCreateInstance`
 *    fails VK_ERROR_INCOMPATIBLE_DRIVER (-7), Chrome disables its own Vulkan
 *    (`hardwareSupportsVulkan:false`) and Dawn only offers SwiftShader.
 *    `--disable-vulkan-surface` makes Chrome copy the frame instead of presenting it
 *    through VK_KHR_surface: Vulkan comes up and Dawn sees `nvidia|ampere`.
 * 3. `requestAdapter({powerPreference:'high-performance'})` returns NULL on this
 *    single-GPU box (a Chromium adapter-selection quirk); the default request works.
 *    Never pass a power preference here.
 *
 * Usage: node wg_probe.mjs [--variant name]
 * Prints ONE JSON line on stdout; diagnostics on stderr. Chrome is always closed.
 * How to change safely: keep the JSON keys stable - the local side builds
 * bench/HISTORY-style rows from them; a failed variant still prints JSON with
 * `ok:false` and an `error`, never throws (the local side would blame the box). */
import { flag, startHtmlServer, launchChrome, closeChrome, openAppPage, gotoApp } from './lib/harness.mjs';

const argv = process.argv.slice(2);
const VARIANT = flag(argv, '--variant', 'webgpu');
const EXTRA = flag(argv, '--flags', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

let out = { ok: false, variant: VARIANT, flags: EXTRA };
let browser;
let server;
try {
  // Trap 1: navigator.gpu is SecureContext-gated, so the page must come from
  // http://127.0.0.1, not about:blank.
  server = await startHtmlServer('<!doctype html><title>wg probe</title><body>probe</body>');
  browser = await launchChrome({ gpu: 'webgpu', extra: EXTRA, protocolTimeout: 120000 });
  const { page } = await openAppPage(browser, { consoleLevels: [] });
  await gotoApp(page, server.url, { waitUntil: 'load', timeout: 60000 });
  out.browser = await browser.version();
  out.secureContext = await page.evaluate('window.isSecureContext');

  /* Two evaluates: an adapter is not serializable, so the first stores it on
   * window.__wgAdapter and returns the report; the second drives it. Splitting here
   * keeps each page function small and names the two failure modes separately. */
  const adapterRes = await page.evaluate(async () => {
    const res = { hasGpu: typeof navigator.gpu === 'object' && navigator.gpu !== null };
    if (!res.hasGpu) return res;
    // No powerPreference (high-performance yields null on this box), and the FIRST
    // request after load can return null while the GPU process brings Dawn up, so
    // retry and report how many attempts it took.
    let adapter = null;
    res.attempts = 0;
    for (let i = 0; i < 10 && adapter === null; i++) {
      res.attempts = i + 1;
      try {
        adapter = await navigator.gpu.requestAdapter();
      } catch (e) {
        res.error = `requestAdapter threw: ${e && e.message}`;
        return res;
      }
      if (!adapter) await new Promise((r) => setTimeout(r, 250));
    }
    if (!adapter) {
      res.error = `requestAdapter() returned null after ${res.attempts} attempts`;
      // Report the power-preference quirk separately: it must not be mistaken for
      // "no WebGPU here" by whoever reads this row.
      try {
        const hp = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        res.highPerformance = hp ? 'adapter' : 'null';
      } catch (e) {
        res.highPerformance = `threw ${e && e.message}`;
      }
      return res;
    }
    window.__wgAdapter = adapter;
    const info = adapter.info ?? {};
    res.adapter = {
      vendor: info.vendor ?? null,
      architecture: info.architecture ?? null,
      device: info.device ?? null,
      description: info.description ?? null,
      isFallback: adapter.isFallbackAdapter,
      features: [...adapter.features].sort(),
      limits: {
        maxBufferSize: adapter.limits.maxBufferSize,
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxComputeWorkgroupsPerDimension: adapter.limits.maxComputeWorkgroupsPerDimension,
        maxComputeInvocationsPerWorkgroup: adapter.limits.maxComputeInvocationsPerWorkgroup,
        maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
        maxTextureDimension2D: adapter.limits.maxTextureDimension2D
      }
    };
    return res;
  });

  const deviceRes = await page.evaluate(async () => {
    const res = {};
    const adapter = window.__wgAdapter;
    if (!adapter) return res;
    // A device is what a renderer needs; a null here is a different failure from a
    // null adapter, so the two are reported separately.
    try {
      const need = ['timestamp-query', 'indirect-first-instance'].filter((f) =>
        adapter.features.has(f)
      );
      const device = await adapter.requestDevice({ requiredFeatures: need });
      window.__wgDevice = device;
      res.device = { features: [...device.features].sort(), lost: false };
      device.lost.then((i2) => {
        res.device.lost = true;
        res.device.lostReason = i2.reason;
      });
    } catch (e) {
      res.deviceError = `${e && e.message}`;
    }
    return res;
  });

  const computeRes = await page.evaluate(async () => {
    const res = {};
    const device = window.__wgDevice;
    if (!device) return res;
    try {
      // Round-trip one compute dispatch, so "adapter exists but cannot submit" is
      // caught here instead of inside the renderer: 1 u32 written, mapped back.
      const buf = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const staging = device.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const mod = device.createShaderModule({
        code: `@group(0) @binding(0) var<storage, read_write> o: array<u32>;
          @compute @workgroup_size(1) fn main() { o[0] = 0x5eed; }`
      });
      const pipe = device.createComputePipeline({ layout: 'auto', compute: { module: mod, entryPoint: 'main' } });
      const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }] });
      const enc = device.createCommandEncoder();
      const pass = enc.beginComputePass();
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg);
      pass.dispatchWorkgroups(1);
      pass.end();
      enc.copyBufferToBuffer(buf, 0, staging, 0, 4);
      device.queue.submit([enc.finish()]);
      await staging.mapAsync(GPUMapMode.READ);
      res.compute = new Uint32Array(staging.getMappedRange())[0];
      staging.unmap();

    } catch (e) {
      res.deviceError = `${e && e.message}`;
    }
    return res;
  });
  const timestampRes = await page.evaluate(async () => {
    const res = {};
    const device = window.__wgDevice;
    if (!device) return res;
    try {
      if (!device.features.has('timestamp-query')) {
        res.timestampOk = false;
        res.timestampError = 'adapter has no timestamp-query feature';
        return res;
      }
      /* GPU ms from WebGPU timestamp queries, so a renderer timer can build on
       * them. A 64x64 compute dispatch of 4096 workgroups is timed begin->end; the
       * number must be small but non-zero and stable across repeats (a broken query
       * returns 0 or NaN, a wrong unit returns ns-as-ms). Same mechanism three's
       * `trackTimestamp` uses for `renderer.info.render.timestamp`. */
      const buf = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const qset = device.createQuerySet({ type: 'timestamp', count: 2 });
      const qbuf = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC
      });
      const qread = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const heavy = device.createShaderModule({
        code: `@group(0) @binding(0) var<storage, read_write> o: array<u32>;
          @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) g: vec3u) {
            o[0] = o[0] + g.x;
          }`
      });
      const hpipe = device.createComputePipeline({ layout: 'auto', compute: { module: heavy, entryPoint: 'main' } });
      const hbg = device.createBindGroup({ layout: hpipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: buf } }] });
      const runs = [];
      for (let k = 0; k < 3; k++) {
        const e = device.createCommandEncoder();
        const p = e.beginComputePass({
          timestampWrites: { querySet: qset, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 }
        });
        p.setPipeline(hpipe);
        p.setBindGroup(0, hbg);
        p.dispatchWorkgroups(4096);
        p.end();
        e.resolveQuerySet(qset, 0, 2, qbuf, 0);
        e.copyBufferToBuffer(qbuf, 0, qread, 0, 16);
        device.queue.submit([e.finish()]);
        await qread.mapAsync(GPUMapMode.READ);
        const t = new BigUint64Array(qread.getMappedRange().slice(0));
        runs.push(Number(t[1] - t[0]) / 1e6); // ns -> ms
        qread.unmap();
      }
      res.timestampMs = runs.map((v) => +v.toFixed(3));
      res.timestampOk = runs.every((v) => Number.isFinite(v) && v > 0 && v < 100);
    } catch (e) {
      res.deviceError = `${e && e.message}`;
    } finally {
      device.destroy();
    }
    return res;
  });
  out.probe = { ...adapterRes, ...deviceRes, ...computeRes, ...timestampRes };

  // The WebGL2 path must keep working under the same flags: the bench
  // runs both backends, and a flag that breaks WebGL would fake a WebGPU win.
  /* The WebGL2 timer query is what every `gpuMs` row comes from today. It must
   * survive the WebGPU flag set, or a WebGL-vs-WebGPU GPU-ms comparison on one
   * Chrome would be impossible. */
  /* Presence of the extension is not enough: with the WebGPU flag set the
   * extension exists but every query can come back unavailable, leaving gpuMs empty.
   * This runs a REAL query round-trip: draw a triangle, TIME_ELAPSED begin/end, poll
   * until it answers, and report the ms plus the disjoint flag. */
  out.webgl2TimerQuery = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const gl = c.getContext('webgl2');
    if (!gl) return { ext: false };
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext) return { ext: false };
    const q = gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    gl.clearColor(0.2, 0.4, 0.8, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.finish();
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    for (let i = 0; i < 200; i++) {
      const ready = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      if (ready) return { ext: true, ready: true, disjoint: !!disjoint, ms: gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6 };
      if (disjoint) return { ext: true, ready: false, disjoint: true };
      await new Promise((r) => setTimeout(r, 10));
    }
    return { ext: true, ready: false, disjoint: !!gl.getParameter(ext.GPU_DISJOINT_EXT) };
  });
  out.webgl2 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return null;
    const d = gl.getExtension('WEBGL_debug_renderer_info');
    return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });

  const a = out.probe.adapter;
  out.gpu = a ? `${a.vendor} | ${a.architecture} | ${a.device}` : null;
  const soft = (s) => /swiftshader|llvmpipe|software/i.test(s ?? '');
  out.ok =
    Boolean(a) &&
    !a.isFallback &&
    !soft(out.gpu) &&
    !soft(out.webgl2) &&
    out.probe.compute === 0x5eed &&
    out.probe.timestampOk === true;
  if (!out.ok) out.error = out.probe.error ?? out.probe.deviceError ?? 'adapter not usable';
} catch (e) {
  out.error = String((e && e.message) || e).slice(0, 400);
} finally {
  if (browser) await closeChrome(browser);
  if (server) await server.close();
}
process.stdout.write(JSON.stringify(out) + '\n');
