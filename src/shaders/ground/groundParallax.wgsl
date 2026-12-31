// groundParallax.wgsl - real depth for the small stones of open soil, near the eye only.
// Purpose (user 12-31 "give real bump to small rock ... cheap, only when close, no popup"): follow the
// eye ray through the scans' own height (parallax occlusion), then look towards the sun for the
// shade a stone throws on its neighbour. Both shrink to nothing by GP_FADE.y, so nothing pops.
// Same cells and weights as gsStones, picked once: the shift is centimetres, a cell is metres.
fn gpHex(td: texture_2d_array<f32>, sd: sampler, uv: vec2<f32>, g: GsCells, layer: i32, lod: f32) -> f32 {
	var h = vec3(0.0);
	if (g.w.x > 0.15) { h.x = textureSampleLevel(td, sd, uv + g.a, layer, lod).b; }
	if (g.w.y > 0.15) { h.y = textureSampleLevel(td, sd, uv + g.b, layer, lod).b; }
	if (g.w.z > 0.15) { h.z = textureSampleLevel(td, sd, uv + g.c, layer, lod).b; }
	return dot(gsStoneW(g.w, h), h);
}
struct GpSoil { e: GsCells, s: GsCells, k: f32, lod: vec2<f32>, tile: vec2<f32> };
/** Height 0..1 of the soil: gravelly earth, or the stony scan where gsSoil lays it. */
fn gpHeight(td: texture_2d_array<f32>, sd: sampler, p: vec2<f32>, g: GpSoil) -> f32 {
	var h = 0.0;
	if (g.k < 1.0) { h += (1.0 - g.k) * gpHex(td, sd, p * g.tile.x, g.e, GS_EARTH, g.lod.x); }
	if (g.k > 0.0) { h += g.k * gpHex(td, sd, p * g.tile.y, g.s, GS_STONY, g.lod.y); }
	return clamp((h - GP_RANGE.x) / (GP_RANGE.y - GP_RANGE.x), 0.0, 1.0);
}
/** xy = shift of the ground point (m), z = light left after the stones' own shade.
 * n = the ground's normal (a ray leaves a slope slower or faster than flat ground);
 * loose = the loose stones of a slope (one scan, its own size) instead of open soil. */
fn gsParallax(td: texture_2d_array<f32>, sd: sampler, p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>,
	eye: vec3<f32>, sun: vec3<f32>, dist: f32, n: vec3<f32>, loose: bool) -> vec3<f32> {
	let near = 1.0 - smoothstep(GP_FADE.x, GP_FADE.y, dist);
	if (near <= 0.0) { return vec3(0.0, 0.0, 1.0); }
	var g: GpSoil;
	g.tile = vec2(GS_SOIL_TILE.x, select(GS_SOIL_TILE.y, 1.0 / GS_DEBRIS_M, loose));
	g.e = gsCells(p * g.tile.x);
	g.s = gsCells(p * g.tile.y);
	g.k = smoothstep(0.44, 0.56, gsNoise(p / 13.0 + 4.2) * 0.6 + gsNoise(p / 41.0 + 8.8) * 0.4);
	if (loose) { g.k = 1.0; }
	let texel = max(length(gx), length(gy)) * 1024.0;
	// never finer than GP_SMOOTH mips: the scan's texel noise would saw the stones' edges
	g.lod = max(log2(max(texel * g.tile, vec2(1e-4))) + 1.0, vec2(GP_SMOOTH));
	let deep = GP_DEPTH * near;
	// height gained over the sloping ground per metre walked along the ray
	let dir = -eye.xz / max(dot(eye, n) / n.y, 0.22) * deep;
	let steps = mix(4.0, GP_STEPS, near);
	let dt = 1.0 / steps;
	var t = 0.0;
	var h = 1.0 - gpHeight(td, sd, p, g);
	var t0 = 0.0;
	var h0 = h;
	for (var i = 0; i < 16; i++) {
		if (t >= h || t >= 1.0) { break; }
		t0 = t;
		h0 = h;
		t += dt;
		h = 1.0 - gpHeight(td, sd, p + dir * t, g);
	}
	let over = t - h;
	let left = h0 - t0;
	let hit = mix(t0, t, clamp(left / max(left + over, 1e-4), 0.0, 1.0));
	let off = dir * hit;
	var lit = 1.0;
	let rise = dot(sun, n) / n.y;
	if (rise > 0.03) {
		let s = sun.xz / max(rise, 0.25) * deep;
		var shade = 0.0;
		for (var i = 1; i <= 4; i++) {
			let u = f32(i) * f32(i) / 16.0 * hit;
			shade = max(shade, (hit - u) - (1.0 - gpHeight(td, sd, p + off + s * u, g)));
		}
		lit = 1.0 - GP_SHADE * near * smoothstep(0.02, 0.3, shade);
	}
	return vec3(off, lit);
}
