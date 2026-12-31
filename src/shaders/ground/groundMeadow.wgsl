fn groundMeadow(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	world: vec3<f32>, k: f32) -> mat4x4<f32> {
	// col0 = colour factor, col1.xy = world x/z tilt of the turf. Neutral where k is 0.
	let p = world.xz;
	let gx = dpdx(world).xz;
	let gy = dpdy(world).xz;
	if (k < 0.01) { return mat4x4<f32>(vec4(1.0), vec4(0.0), vec4(0.0), vec4(0.0)); }
	let t = GS_MEADOW_TILE;
	// tufts and stones, then the lie of whole patches: a photo from above at two scales
	let a = gsHex(ta, sa, td, sd, p * t.x, gx * t.x, gy * t.x, GS_MEADOW);
	let b = gsHex(ta, sa, td, sd, p.yx * t.y, gx.yx * t.y, gy.yx * t.y, GS_MEADOW);
	let la = clamp(gsLum(a.a) / 0.131, 0.25, 2.4);
	let lb = clamp(gsLum(b.a) / 0.131, 0.25, 2.4);
	let tone = pow(la, GS_MEADOW_GAIN.x) * pow(lb, GS_MEADOW_GAIN.y);
	// the scan's thin places (blue against green: stone dust, no turf) dry out
	let thin = smoothstep(0.25, 0.75, b.a.b / max(b.a.g, 1e-4));
	let tint = mix(GS_MEADOW_LUSH, GS_MEADOW_DRY, thin);
	let col = mix(vec3(1.0), clamp(tone, 0.3, 2.2) * tint, k);
	let n = (a.d.xy * 0.8 + b.d.yx * 0.7) * k;
	return mat4x4<f32>(vec4(col, 1.0), vec4(n, 0.0, 0.0), vec4(0.0), vec4(0.0));
}
