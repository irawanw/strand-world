// rasterCommon.wgsl - shared vertex stage for R1c passes A/B (raster traversal).
// Concatenate common.wgsl FIRST (provides Box), then this, then peelA/peelB.
// RCam is a separate uniform so the R1 compute Cam layout is untouched.

struct RCam {
  viewProj: mat4x4f,
  origin: vec3f, pad0: f32,
};

@group(0) @binding(0) var<uniform> rc: RCam;
@group(0) @binding(1) var<storage, read> boxes: array<Box>;
@group(0) @binding(3) var<storage, read> visible: array<u32>;   // step 3 cull list

// 8 shared cube corners + a 36-entry index buffer: drawIndexed(36, n) reads the Box
// from the storage buffer only 8x per instance instead of 36x (playbook 4.9 risk note).
struct VOut {
  @builtin(position) @invariant pos: vec4f,
  @location(0) @interpolate(flat) id: u32
};

// Identical vertex math in pass A and both peels (playbook 4.9: @invariant + equal depth).
@vertex
fn vs(@location(0) corner: vec3f, @builtin(instance_index) ii: u32) -> VOut {
  let b = boxes[visible[ii]];
  let p = b.bmin + corner * (b.bmax - b.bmin);
  var o: VOut;
  o.pos = rc.viewProj * vec4f(p, 1.0);   // viewProj = proj*R*T(-eye), world-space (single source)
  o.id = b.plant;
  return o;
}
