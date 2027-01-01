// groundFarm.wgsl - terraced vegetable fields where the satellite saw them (called by groundMain.wgsl).
// Twin of world/farmPlots.ts: the same plots, beds and hashes, so the plants stand on the beds painted here.
fn gsFarm(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, share: f32, viewZ: f32) -> GsSoil {
	var r: GsSoil;
	let bend = vec2(gsNoise(p * GF_WARP.y + 3.5), gsNoise(p * GF_WARP.y + 31.5)) - 0.5;
	let t = p + bend * GF_WARP.x;
	var q = vec2(t.x * GF_TURN.x + t.y * GF_TURN.y, t.y * GF_TURN.x - t.x * GF_TURN.y);
	let row = floor(q.y / GF_PLOT.y);
	q.x += gsHash(vec2(row, 77.0)).x * GF_PLOT.x;
	let id = vec2(floor(q.x / GF_PLOT.x), row);
	let at = q - id * GF_PLOT;
	let h = gsHash(id + 211.0);
	let crop = i32(min(3.0, h.x * 4.0));
	let side = min(at, GF_PLOT - at);
	let edge = min(side.x, side.y);
	let long = fract(h.y * 7.0) < 0.5;
	// the share frays plot by plot: a field is ploughed or it is not
	r.k = smoothstep(0.42, 0.58, share + (h.y - 0.5) * 0.3);
	if (r.k <= 0.0) { return r; }

	let w = GS_SOIL_TILE.x;
	let e = gsStones(ta, sa, td, sd, p * w, gx * w, gy * w, GS_EARTH);
	let close = 1.0 - smoothstep(30.0, 110.0, viewZ);
	let lit = mix(1.0, clamp(gsLum(e.a) / 0.075, 0.45, 1.8), 0.3 + 0.55 * close);
	let bed = (select(at.x, at.y, long)) * GF_BED;
	let wave = cos(6.2831853 * bed); // 1 on the furrow, -1 on the bed
	// rows thinner than a pixel become their mean
	let wide = 1.0 - smoothstep(0.25, 0.6, length(gx + gy) * GF_BED);
	let top = mix(0.5, smoothstep(0.25, -0.45, wave), wide);
	var col = GF_SOIL * lit * mix(1.0, mix(0.62, 1.12, top), wide) * mix(0.85, 1.2, h.y);
	// the plants themselves stand close to the eye (catalog/javaPlants.ts); their colour takes over where they end
	let grown = mix(0.6, 1.0, fract(h.y * 13.0)) * select(1.0, 0.3, crop == 3);
	let leaf = GF_CROP[crop] * mix(0.8, 1.15, gsNoise(p / 2.3 + 8.0));
	col = mix(col, leaf, top * grown * mix(0.25, 0.85, smoothstep(12.0, 70.0, viewZ)));
	// the bank between two plots: turf, a little higher
	let bank = 1.0 - smoothstep(GF_EDGE * 0.35, GF_EDGE * 0.75, edge + (e.d.z - 0.14) * close);
	let bankOn = bank * (1.0 - 0.45 * smoothstep(0.3, 1.2, length(gx + gy)));
	col = mix(col, GF_BANK * mix(0.7, 1.25, gsNoise(p / 0.9 + 2.0)), bankOn);
	r.col = col;
	// beds tilt the light across the rows
	let dir = select(vec2(GF_TURN.x, GF_TURN.y), vec2(-GF_TURN.y, GF_TURN.x), long);
	r.n = e.d.xy * 0.9 * close + dir * sin(6.2831853 * bed) * -0.5 * wide * (1.0 - bankOn);
	return r;
}
