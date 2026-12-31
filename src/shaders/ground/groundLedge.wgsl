fn groundLedge(td: texture_2d_array<f32>, sd: sampler, world: vec3<f32>, n: vec3<f32>, moist: f32, drain: f32) -> f32 {
	// share of bare rock under a blade on a steep face: groundSurface.wgsl's own field, read
	// at a fixed mip (a vertex has no derivatives). 0 on gentle ground, for free.
	let slopeDeg = degrees(acos(clamp(n.y, -1.0, 1.0)));
	if (slopeDeg < 20.0) { return 0.0; }
	let wz = step(0.5, (n.z * n.z) / max(n.x * n.x + n.z * n.z, 1e-5));
	let p = gsFace(world, wz);
	let uv = p / GS_BENCH_M;
	let h2 = (gsHexLod(td, sd, uv, GS_SLAB, 2.0) - 0.33) / 0.13;
	let c = p * GS_CRAG;
	let crag = (textureSampleLevel(td, sd, c, GS_SLAB, 1.0).b
		+ textureSampleLevel(td, sd, c.yx * 0.37 + 0.31, GS_SLAB, 0.0).b - 0.66) / 0.19;
	let bare = gsBare(slopeDeg, crag, h2, gsNoise(world.xz / 170.0), moist, drain);
	return smoothstep(-0.10, 0.18, bare);
}
