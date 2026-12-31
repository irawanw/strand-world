// peel.wgsl - R1c pass A (depth-only) + pass B (K=2 id peels).
// Concatenate: common.wgsl + rasterCommon.wgsl + this file. All entry points share the
// one pipeline family; A writes no colour, B writes r32uint ids.

// Pass A: depth-only (no colour target). @invariant on vs.pos in rasterCommon guarantees
// the depth written here matches peel-1's depthCompare:'equal' test bit for bit.
@fragment
fn fsDepth(_v: VOut) { }

// Pass B peel 1: draw boxes with depthCompare:'equal' against pass A's depth; the first
// box at exactly the A depth wins -> id0.
@fragment
fn fsId0(v: VOut) -> @location(0) u32 { return v.id; }

// Pass B peel 2: bind pass A's depth as texture_depth_2d (group 0 binding 2), depth test
// 'less' into a SECOND depth buffer, discard anything in front of / equal to A's depth.
// The nearest box strictly behind the first survives -> id1.
@group(0) @binding(2) var depthA: texture_depth_2d;
@fragment
fn fsId1(v: VOut) -> @location(0) u32 {
  let xy = vec2i(v.pos.xy);
  let da = textureLoad(depthA, xy, 0);
  if (v.pos.z <= da + 1e-6) { discard; }
  return v.id;
}

// Debug: colour by plant id hash (compare with the R1 solid trace image pixel for pixel).
@fragment
fn fsId0Debug(v: VOut) -> @location(0) vec4f {
  let h = pcg(v.id + 7u);
  return vec4f(f32(h & 255u) / 255.0, f32((h >> 8u) & 255u) / 255.0, f32((h >> 16u) & 255u) / 255.0, 1.0);
}
