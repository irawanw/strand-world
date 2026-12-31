// peelCrown.wgsl - demo raster peel: write the plant id only INSIDE an ellipsoid that
// approximates the crown, so the march's box silhouette never shows as a straight cut.
// Concatenate: common.wgsl + rasterCommon.wgsl + this file (after peel.wgsl).
@group(0) @binding(4) var<uniform> cr: vec4f; // crown radii in box-local units (xyz), pad

@fragment
fn fsId0Crown(v: VOut) -> @location(0) u32 {
  let d = (v.local - vec3f(0.5, 0.58, 0.5)) / cr.xyz;
  if (dot(d, d) > 1.0) { discard; }
  return v.id;
}

@fragment
fn fsId1Crown(v: VOut) -> @location(0) u32 {
  let d = (v.local - vec3f(0.5, 0.58, 0.5)) / cr.xyz;
  if (dot(d, d) > 1.0) { discard; }
  let xy = vec2i(v.pos.xy);
  if (v.pos.z <= textureLoad(depthA, xy, 0) + 1e-6) { discard; }
  return v.id;
}
