// groundReliefLib.wgsl - the near-ground height field, native so the branch in
// groundRelief.wgsl skips it for everything past the fade.
// Twin of world/groundRelief.ts reliefRawCpu + world/groundSoil.ts soilDipCpu: same hash
// (render/tsl/hashContract.ts), same octaves. RL_* constants come from groundReliefTsl.ts.
/** Shallow scours and craters with a low rim (groundSoil.ts soilDipCpu). */
fn rlDip(xz: vec2<f32>) -> f32 {
	let a = RL_W.x * rlNoise(xz / RL_CELL.x + RL_OFF.x) + RL_W.y * rlNoise(xz / RL_CELL.y + RL_OFF.y);
	let dip = -RL_DIP.x * smoothstep(RL_DIP.y, RL_DIP.z, a);
	let i = floor(xz / RL_CRATER_CELL);
	let pq = rlHash(i + vec2(733.0, 311.0));
	if (pq.x >= RL_CRATER_SHARE) { return dip; }
	let r = RL_CRATER_R.x + (RL_CRATER_R.y - RL_CRATER_R.x) * pq.y * pq.y;
	let m = RL_CRATER_R.y * 1.7;
	let d = length(xz - (i * RL_CRATER_CELL + m + rlHash(i + vec2(101.0, 57.0)) * (RL_CRATER_CELL - 2.0 * m))) / r;
	if (d > 1.7) { return dip; }
	let bowl = (1.0 - smoothstep(0.0, 1.0, d)) * RL_CRATER_FORM.x;
	let rim = smoothstep(0.7, 1.05, d) * (1.0 - smoothstep(1.05, 1.7, d)) * RL_CRATER_FORM.y;
	return dip + (rim - bowl) * r;
}
fn reliefRawAt(t: texture_2d<f32>, s: sampler, xz: vec2<f32>) -> f32 {
	let u0 = vec2(RL_ROT0.x * xz.x - RL_ROT0.y * xz.y, RL_ROT0.y * xz.x + RL_ROT0.x * xz.y) * RL_OCT0.x;
	let u1 = vec2(RL_ROT1.x * xz.x - RL_ROT1.y * xz.y, RL_ROT1.y * xz.x + RL_ROT1.x * xz.y) * RL_OCT1.x;
	return (textureSampleLevel(t, s, u0, 0.0).x * 2.0 - 1.0) * RL_OCT0.y
		+ (textureSampleLevel(t, s, u1, 0.0).y * 2.0 - 1.0) * RL_OCT1.y + rlDip(xz);
}
