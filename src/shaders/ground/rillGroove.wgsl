// rillGroove.wgsl - the thin grooves rain leaves on steep bare ground, metres apart: too small for any height map.
// rlHash, rlNoise: groundNoise.wgsl.
/** Sharp ribs: height 0..1 (x) and its slope along the lattice's two axes (yz). */
fn rlRidge(p: vec2<f32>) -> vec3<f32> {
	let i = floor(p);
	let f = p - i;
	let u = f * f * (3.0 - 2.0 * f);
	let du = 6.0 * f * (1.0 - f);
	let a = rlHash(i).x;
	let b = rlHash(i + vec2(1.0, 0.0)).x - a;
	let c = rlHash(i + vec2(0.0, 1.0)).x - a;
	let d = rlHash(i + vec2(1.0, 1.0)).x - a - b - c;
	let v = 2.0 * (a + b * u.x + c * u.y + d * u.x * u.y) - 1.0;
	return vec3(1.0 - abs(v), -2.0 * sign(v) * du * vec2(b + d * u.y, c + d * u.x));
}
/** Height 0..1 (x) and its slope per metre along x and z (yz) where the ground faces `face`: two of eight directions, blended.
 * Big grooves 5 m wide, small ones under 2 m. */
fn rlGroove(p: vec3<f32>, face: vec2<f32>, small: f32) -> vec3<f32> {
	let t = atan2(face.y, face.x) / 0.78539816 + 8.0;
	let w = smoothstep(0.35, 0.65, fract(t));
	var r = vec3(0.0);
	let bend = (rlNoise(p.xz / 23.0 + 7.0) - 0.5) * 16.0 + (rlNoise(p.xz / 7.0 + 31.0) - 0.5) * 4.0;
	for (var i = 0; i < 2; i++) {
		let k = select(w, 1.0 - w, i == 0);
		if (k <= 0.0) { continue; }
		let a = (floor(t) + f32(i)) * 0.78539816;
		let along = vec2(-sin(a), cos(a));
		// water wanders: no groove runs straight for more than a few metres
		let u = dot(p.xz, along) + bend;
		let big = rlRidge(vec2(u / 5.0, p.y / 17.0));
		var h = vec2(big.x, big.y / 5.0);
		if (small > 0.0) {
			let fine = rlRidge(vec2(u / 1.7 + 31.0, p.y / 5.0));
			h = mix(h, vec2(fine.x, fine.y / 1.7), 0.3 * small);
		}
		r += k * vec3(h.x, along * h.y);
	}
	return r;
}
/** A texel averages a whole gully's two walls; this gives them their steepness back. */
const FAR_RELIEF: f32 = 1.8;
/** Far gullies: slope they add to the ground (xy; no far mesh carries them) and how deep a point lies in them (z). */
fn rlFar(t: texture_2d_array<f32>, s: sampler, at: vec4<f32>, p: vec3<f32>, viewZ: f32) -> vec3<f32> {
	let uv = (p.xz - at.xy) * at.z + 0.5;
	let lod = max(0.0, log2(viewZ / 18800.0));
	let e = at.z * 20.0 * exp2(lod);
	let a = textureSampleLevel(t, s, uv + vec2(e, 0.0), 1, lod).r;
	let b = textureSampleLevel(t, s, uv + vec2(-0.5, 0.8660254) * e, 1, lod).r;
	let c = textureSampleLevel(t, s, uv + vec2(-0.5, -0.8660254) * e, 1, lod).r;
	let around = textureSampleLevel(t, s, uv, 1, lod + 3.0).r;
	return vec3(vec2(2.0 * a - b - c, 1.7320508 * (b - c)) / (3.0 * e) * at.z * FAR_RELIEF, ((a + b + c) / 3.0 - around) * 0.25) * at.w;
}
