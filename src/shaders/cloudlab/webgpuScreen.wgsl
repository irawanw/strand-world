// webgpuScreen.wgsl - per-pixel screen-space cloud trace in WGSL compute (C1 + C3).
// Purpose: one invocation per TRACED half-res pixel: on a 2x2 Bayer frame the
// caller dispatches the traced-pixel grid (px = 2*gid + cell, 1/4 of the pixels,
// no idle SIMT lanes), and on a reset frame every half-res pixel. Reads the post target's multisampled depth
// (nearest of the 2x2 full-res block), builds the world ray from
// uScreen.invViewProj, stops the ray at the geometry hit (tMaxKm) and calls the
// SAME Cloud Lab integrate()/scatter()/advect()/boundary() the map uses
// (webgpuLayer.wgsl - no look maths copied here). Untraced pixels are not
// dispatched; webgpuRecon.wgsl reconstructs them from history.
// Inputs: uCommon/uTrace packed per frame by CloudLabSystem; uScreen (binding
// 13, layout in webgpuScreenCommon.wgsl); sceneDepth (11,
// texture_depth_multisampled_2d). Module pieces: webgpuCommon + webgpuVolume +
// webgpuTraceBind + webgpuSky + webgpuLayer + webgpuScreenCommon + this file.
// Outputs: mapOut (binding 9) premultiplied cloud rgb + transmittance alpha for
// traced pixels; cloudZOut (binding 12, rg32float) x = opacity-weighted cloud
// depth in km (ray limit when clear), y = cloud entry depth km (0 if inside).
// Invariants: row 0 = top of the screen on both outputs; geometry test is
// `d >= 0.99999`; linearisation viewZ = near*far/(far - d*(far-near)) matches
// App camera (0.3, 20000); the blanket march is capped at 12 km here (map keeps
// 42) and fog takes the rest. Mode 2 (every 4th frame) runs no trace pass. How to change safely: never change the look maths
// here - edit webgpuLayer; keep the ray math in webgpuScreenCommon.

@group(0) @binding(11) var sceneDepth: texture_depth_multisampled_2d;
@group(0) @binding(12) var cloudZOut: texture_storage_2d<rg32float, write>;
@group(0) @binding(13) var<uniform> uScreen: Screen;
@group(0) @binding(14) var detailTex: texture_3d<f32>;
@group(0) @binding(15) var detailSamp: sampler;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let halfW = i32(uScreen.res.x);
  let halfH = i32(uScreen.res.y);
  // Compact dispatch: on a checkerboard frame the caller dispatches only the
  // traced-pixel grid (one invocation per 2x2 Bayer cell), so no SIMT lane is
  // wasted on an untraced pixel; a reset frame dispatches the full half-res grid.
  // A skip frame (mode 2) runs no trace pass at all.
  let c = cellParity(i32(uScreen.mode.x));
  // Mode 1 (reset) dispatches the full half-res grid; mode 3 (moving camera)
  // a checkerboard (half the pixels) whose parity is uScreen.mode.x.
  let reset = i32(uScreen.mode.y) == 1;
  let moving = i32(uScreen.mode.y) == 3;
  let gy = i32(gid.y);
  let checker = vec2i(i32(gid.x) * 2 + ((gy + i32(uScreen.mode.x)) & 1), gy);
  var px = select(vec2i(i32(gid.x) * 2 + c.x, gy * 2 + c.y), vec2i(i32(gid.x), gy), reset);
  if (moving) { px = checker; }
  if (px.x >= halfW || px.y >= halfH) { return; }
  let fullMax = vec2i(i32(uScreen.res.z) - 1, i32(uScreen.res.w) - 1);
  // A2: trace to infinity when any full-res pixel in the 2x2 block is sky.
  let ndc = halfNdc(vec2f(f32(px.x), f32(px.y)), uScreen.res.xy);
  let rd = worldRay(ndc, uScreen.invViewProj, uScreen.camWorld.xyz);
  let near = uScreen.frame.y;
  let far = uScreen.frame.z;
  let cosFwd = max(dot(rd, uScreen.camFwd.xyz), 1e-4);
  let d = a2Depth(sceneDepth, px, fullMax, rd, uScreen.camKm.y, cosFwd, near, far);
  let viewZ = viewZFromDepth(d, near, far);
  var tMaxKm = 1e9;
  if (d < 0.99999) { tMaxKm = viewZ / cosFwd / 1000.0; }
  let mu = clamp(dot(rd, uCommon.sun.xyz), -1.0, 1.0);
  let air = skyAir(rd, uTrace.astroSun.xyz);
  // Stable IGN + R2 jitter (webgpuScreenCommon.wgsl): per-texel spatial decorrelation
  // plus a 16-frame low-discrepancy temporal cycle that webgpuRecon.wgsl averages.
  let jitter = stableJitter(px, i32(uScreen.frame.x), halfW);
  // Blanket decks: cap the march at 12 km and let fog take the rest.
  let tPass = select(tMaxKm, min(tMaxKm, 12.0), blanket());
  let out = integrate(rd, mu, jitter, air, tPass);
  textureStore(mapOut, px, out.col);
  let opac = 1.0 - out.col.a;
  var zKm = tMaxKm;
  if (opac > 0.001) { zKm = out.first / opac; }
  // A2 FIX3: distance (km) along this ray to the cloud layer's vertical slab
  // [originY, originY + span.y/2] = world [900 m, 3900 m]; 0 = camera inside.
  // Unlike intersect()'s 140 km horizontal box (which contains the ground eye),
  // this gives a finite cloud entry for ground/low-flight cameras so leaves are
  // correctly classified as outside-and-nearer than the cloud.
  let loY = 0.0;
  let hiY = 0.5 * uCommon.span.y;
  let eye = uTrace.eye.xyz;
  var entryKm = 0.0;
  if (eye.y < loY) {
    entryKm = select(1e9, (loY - eye.y) / max(rd.y, 1e-4), rd.y > 1e-4);
  } else if (eye.y > hiY) {
    entryKm = select(1e9, (eye.y - hiY) / max(-rd.y, 1e-4), rd.y < -1e-4);
  }
  textureStore(cloudZOut, px, vec4f(zKm, entryKm, 0.0, 0.0));
}
