fn groundSlot(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	ts: texture_2d_array<f32>, ss: sampler, xz: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>,
	layer: f32, tile: vec2<f32>, flipShare: f32, farMix: f32, w: f32) -> mat4x4<f32> {
	// a layer that does not show costs nothing
	if (w < 0.004) { return mat4x4<f32>(vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0)); }
	let l = i32(layer + 0.5);
	var a = vec3(0.0);
	var d = vec3(0.0);
	var s = vec2(0.0);
	if (farMix < 1.0) {
		let u = slotUv(xz, dx, dy, max(tile.x, 0.001), flipShare);
		a = slotLin(textureSampleGrad(ta, sa, u.uv, l, u.gx, u.gy).rgb) * (1.0 - farMix);
		let c = textureSampleGrad(td, sd, u.uv, l, u.gx, u.gy).rgb;
		d = vec3(slotBump(c.xy, u.h, u.flip), c.z) * (1.0 - farMix);
		s = textureSampleGrad(ts, ss, u.uv, l, u.gx, u.gy).rg * (1.0 - farMix);
	}
	if (farMix > 0.0) {
		let u = slotUv(xz, dx, dy, max(tile.y, 0.001), flipShare);
		a += slotLin(textureSampleGrad(ta, sa, u.uv, l, u.gx, u.gy).rgb) * farMix;
		let c = textureSampleGrad(td, sd, u.uv, l, u.gx, u.gy).rgb;
		d += vec3(slotBump(c.xy, u.h, u.flip), c.z) * farMix;
		s += textureSampleGrad(ts, ss, u.uv, l, u.gx, u.gy).rg * farMix;
	}
	return mat4x4<f32>(vec4(a, d.z), vec4(d.xy, s), vec4(0.0), vec4(0.0));
}
