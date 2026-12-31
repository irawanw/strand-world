fn reliefDyWg(t: texture_2d<f32>, s: sampler, xz: vec2<f32>, w: f32) -> f32 {
	if (w <= 0.0) { return 0.0; }
	return reliefRawAt(t, s, xz) * w;
}
