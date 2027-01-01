// lensWater.wgsl - the scene seen through a wet glass: beads of cloud water and drops that run down.
// Purpose: called once per pixel by the composite (render/post/postSystemWebGpu.ts). Inputs: the scene target, uv with
// row 0 on top, aspect, state = wetness, run phase (shaders/cloudlab/webgpuLens.wgsl). Output: xy = uv to read the
// scene at, z = light of the drop's rim (around 1), w = how much mist lies on the glass here.
// Invariants: wetness 0 returns the uv untouched; drops grow and shrink with wetness, none appears at full size.
// How to change safely: sizes are in screen heights; keep the bend under 0.1 or the picture tears at the border.
fn lensWater(uv: vec2<f32>, aspect: f32, state: vec4<f32>) -> vec4<f32> {
	let wet = state.x;
	if (wet < 0.004) { return vec4(uv, 1.0, 0.0); }
	let p = vec2(uv.x * aspect, uv.y);
	var bend = vec2(0.0);
	var rim = 0.0;
	var body = 0.0;
	// beads: two sizes, each cell fills at its own wetness
	for (var i = 0; i < 2; i++) {
		let n = select(34.0, 15.0, i == 1);
		var q = p * n + f32(i) * 17.3;
		q.y += lensHash(vec2(floor(q.x), 3.0 + f32(i))).x * 7.0; // no rows
		let id = floor(q);
		let h = lensHash(id + f32(i) * 91.0);
		let g = lensHash(id + 47.0);
		let full = select(0.92, 0.5, i == 1);
		let size = smoothstep(h.x * 0.85 + 0.05, h.x * 0.85 + 0.35, wet * full + 0.05) * mix(0.07, 0.34, h.y * h.y * h.y);
		if (size > 0.01) {
			var d = q - id - 0.5 - (g - 0.5) * (0.98 - 2.0 * size);
			d.y *= 0.88;
			let r = length(d) / size;
			let inside = 1.0 - smoothstep(0.82, 1.0, r);
			bend -= d / n * 1.9 * inside;
			rim += inside * (0.35 * d.y / size - 0.5 * smoothstep(0.6, 1.0, r));
			body = max(body, inside);
		}
	}
	// runners: one drop a column, slipping and sticking, with a cleared track behind it
	let cols = 11.0;
	let cx = floor(p.x * cols);
	let h = lensHash(vec2(cx, 5.0));
	let on = smoothstep(0.35 + 0.5 * h.x, 0.6 + 0.5 * h.x, wet);
	var track = 0.0;
	if (on > 0.0) {
		let speed = floor(3.0 + h.y * 6.0) / 64.0; // whole turns in the phase's 64 s, so it wraps unseen
		let turn = state.y * speed + h.x;
		let life = fract(turn);
		let k = lensHash(vec2(cx, floor(turn) + 11.0));
		let fall = life + 0.035 * sin(life * 40.0 + k.x * 6.0);
		let y = fall * 1.5 - 0.25;
		let sway = 0.1 * sin(p.y * 19.0 + k.x * 30.0) + 0.06 * sin(p.y * 47.0 + k.y * 9.0);
		let x = fract(p.x * cols) - 0.5 - (k.y - 0.5) * 0.45 - sway;
		let size = mix(0.13, 0.24, k.x) * on;
		var d = vec2(x, (p.y - y) * cols);
		d.y *= select(1.0, 0.6, d.y < 0.0); // drawn out upwards
		let r = length(d) / size;
		let inside = 1.0 - smoothstep(0.8, 1.0, r);
		bend = mix(bend, -d / cols * 2.0, inside);
		rim = mix(rim, 0.35 * d.y / size - 0.45 * smoothstep(0.6, 1.0, r), inside);
		body = max(body, inside);
		let behind = smoothstep(0.0, 0.03, y - p.y) * (1.0 - smoothstep(0.15, 0.55, y - p.y));
		track = (1.0 - smoothstep(size * 0.45, size * 0.9, abs(x))) * behind * on;
		bend = mix(bend, vec2(-x / cols * 0.5, 0.0), track * (1.0 - inside) * 0.7);
		rim *= 1.0 - track * (1.0 - inside) * 0.7;
	}
	let at = uv + vec2(bend.x / aspect, bend.y);
	return vec4(clamp(at, vec2(0.002), vec2(0.998)), 1.0 + rim * 0.55, smoothstep(0.1, 0.8, wet) * (1.0 - body) * (1.0 - 0.8 * track));
}
fn lensHash(p: vec2<f32>) -> vec2<f32> {
	let q = vec2<u32>(vec2<i32>(p));
	var x = q.x * 1597334677u + q.y * 3812015801u;
	x = (x ^ (x >> 15u)) * 2246822519u;
	let y = (x ^ (x >> 13u)) * 3266489917u;
	return vec2<f32>(f32(x >> 8u), f32((y ^ (y >> 16u)) >> 8u)) / 16777215.0;
}
