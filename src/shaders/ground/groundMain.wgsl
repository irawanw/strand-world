fn groundMain(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	world: vec3<f32>, n: vec3<f32>, slopeDeg: f32, moist: f32, drain: f32, curv: f32,
	soil: f32, viewZ: f32, eyePos: vec3<f32>, sun: vec3<f32>, paint: f32, sand: mat3x3<f32>, rock: vec4<f32>, place: vec4<f32>) -> mat4x4<f32> {
	let dx = dpdx(world);
	let dy = dpdy(world);
	// what the satellite saw lies on everything but walls and hides what it lies on
	var a: GsSoil;
	var k = 0.0;
	// savanna (up to a quarter) keeps the turf, only its colour is the land's (landLookTsl.ts)
	if (paint >= 0.2) {
		a = gsAsh(ta, sa, td, sd, world.xz, dx.xz, dy.xz, clamp(paint * 3.3 - 0.66, 0.0, 1.0), clamp(paint * 2.0 - 1.0, 0.0, 1.0), sand, viewZ);
		// loose ash lies on crater walls too; only cliffs are bare rock
		k = a.k * (1.0 - smoothstep(52.0, 64.0, slopeDeg));
	} else if (paint <= -0.01) {
		a = gsFarm(ta, sa, td, sd, world.xz, dx.xz, dy.xz, -paint, viewZ);
		k = a.k * (1.0 - smoothstep(GF_STEEP.x, GF_STEEP.y, slopeDeg));
	}
	let top = mat4x4<f32>(vec4(a.col, k), vec4(normalize(n + vec3(a.n.x, 0.0, a.n.y)), 0.95), vec4(0.0), vec4(0.0));
	if (k > 0.995) { return top; }
	// the one call on purpose: every call is compiled in anew, and this is most of the shader
	var res = groundCover(ta, sa, td, sd, world, n, slopeDeg, moist, drain, curv, soil, viewZ, eyePos, sun, dx, dy, rock, place);
	if (k <= 0.0) { return res; }
	let all = k + res[0].w * (1.0 - k);
	let over = k / max(all, 1e-4);
	res[0] = vec4(mix(res[0].xyz, a.col, over), all);
	res[1] = vec4(normalize(mix(res[1].xyz, top[1].xyz, over)), mix(res[1].w, 0.95, over));
	return res;
}
