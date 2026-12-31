// groundNoise.wgsl - the world hash and value noise (render/tsl/hashContract.ts, bit for bit).
fn rlHash(p: vec2<f32>) -> vec2<f32> {
	let c = vec2<u32>(vec2<i32>(floor(p))) & vec2<u32>(0xFFFFu);
	var x = c.x * 1664525u + 1013904223u + c.y * 31u;
	var y = c.y * 1664525u + 1013904223u + c.x * 17u;
	x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u;
	y ^= y >> 13u; y *= 0x9e3779b1u; y += x; y ^= y >> 16u;
	return vec2(f32(x), f32(y)) / 4294967295.0;
}
fn rlNoise(p: vec2<f32>) -> f32 {
	let i = floor(p);
	let f = p - i;
	let u = f * f * (3.0 - 2.0 * f);
	return mix(mix(rlHash(i).x, rlHash(i + vec2(1.0, 0.0)).x, u.x),
		mix(rlHash(i + vec2(0.0, 1.0)).x, rlHash(i + vec2(1.0, 1.0)).x, u.x), u.y);
}
