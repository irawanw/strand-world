fn reliefVaryWg(t: texture_2d<f32>, s: sampler, xz: vec2<f32>, w: f32) -> vec3<f32> {
	if (w <= 0.0) { return vec3(0.0, 0.0, 1.0); }
	let h0 = reliefRawAt(t, s, xz);
	let gx = (reliefRawAt(t, s, xz + vec2(RL_STEP, 0.0)) - h0) / RL_STEP;
	let gz = (reliefRawAt(t, s, xz + vec2(0.0, RL_STEP)) - h0) / RL_STEP;
	let dip = 1.0 - smoothstep(RL_DARK.y, RL_DARK.x, h0);
	return vec3(vec2(gx, gz) * w * RL_GAIN, 1.0 - dip * w * RL_DARK.z);
}
