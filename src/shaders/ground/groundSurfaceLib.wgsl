// groundSurfaceLib.wgsl - helpers of groundSurface.wgsl (see that header).
struct GsTex { a: vec3<f32>, d: vec3<f32> };

fn gsHash(p: vec2<f32>) -> vec2<f32> {
	let q = vec2<u32>(vec2<i32>(p));
	var x = q.x * 1597334677u + q.y * 3812015801u;
	x = (x ^ (x >> 15u)) * 2246822519u;
	let y = (x ^ (x >> 13u)) * 3266489917u;
	return vec2<f32>(f32(x >> 8u), f32((y ^ (y >> 16u)) >> 8u)) / 16777215.0;
}

/** Smooth value noise in [0,1]; p in lattice units. */
fn gsNoise(p: vec2<f32>) -> f32 {
	let i = floor(p);
	let f = fract(p);
	let u = f * f * (3.0 - 2.0 * f);
	return mix(mix(gsHash(i).x, gsHash(i + vec2(1.0, 0.0)).x, u.x),
		mix(gsHash(i + vec2(0.0, 1.0)).x, gsHash(i + vec2(1.0, 1.0)).x, u.x), u.y);
}

fn gsLum(c: vec3<f32>) -> f32 { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

/** One scan without a visible repeat: hex cells, each with its own offset (no rotation,
 * so layered rock keeps its layers level). Weights are sharpened, so most pixels pay one
 * or two of the three taps. d.xy = tangent normal [-1,1], d.z = height [0,1]. */
fn gsHex(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, layer: i32) -> GsTex {
	return gsHexIf(ta, sa, td, sd, uv, gx, gy, layer, true);
}
/** gsHex without the colour reads where the caller does not need them (a stays 0). */
fn gsHexIf(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, layer: i32, colour: bool) -> GsTex {
	let q = uv * 1.35;
	let st = vec2(q.x - 0.57735027 * q.y, 1.15470054 * q.y);
	let b = floor(st);
	let f = st - b;
	let t = 1.0 - f.x - f.y;
	var w = vec3(t, f.y, f.x);
	var c0 = b;
	var c1 = b + vec2(0.0, 1.0);
	var c2 = b + vec2(1.0, 0.0);
	if (t <= 0.0) {
		w = vec3(-t, 1.0 - f.y, 1.0 - f.x);
		c0 = b + vec2(1.0, 1.0);
		c1 = b + vec2(1.0, 0.0);
		c2 = b + vec2(0.0, 1.0);
	}
	w = w * w * w;
	w = w * w;
	w = w / (w.x + w.y + w.z);
	w = max(w - 0.07, vec3(0.0)); // most pixels end with one or two reads, not three
	w = w / (w.x + w.y + w.z);
	var a = vec3(0.0);
	var d = vec3(0.0);
	if (w.x > 0.0) {
		let o = uv + gsHash(c0);
		if (colour) { a += w.x * textureSampleGrad(ta, sa, o, layer, gx, gy).rgb; }
		d += w.x * textureSampleGrad(td, sd, o, layer, gx, gy).rgb;
	}
	if (w.y > 0.0) {
		let o = uv + gsHash(c1);
		if (colour) { a += w.y * textureSampleGrad(ta, sa, o, layer, gx, gy).rgb; }
		d += w.y * textureSampleGrad(td, sd, o, layer, gx, gy).rgb;
	}
	if (w.z > 0.0) {
		let o = uv + gsHash(c2);
		if (colour) { a += w.z * textureSampleGrad(ta, sa, o, layer, gx, gy).rgb; }
		d += w.z * textureSampleGrad(td, sd, o, layer, gx, gy).rgb;
	}
	var r: GsTex;
	r.a = pow(a, vec3(2.2));
	// the scans store green as image-up and v runs image-down: -y is the slope along +v
	r.d = vec3(d.x * 2.0 - 1.0, 1.0 - d.y * 2.0, d.z);
	return r;
}

/** Height only, two taps at two unrelated sizes: the lie of whole crags. */
fn gsCrag(td: texture_2d_array<f32>, sd: sampler, uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, layer: i32) -> f32 {
	let a = textureSampleGrad(td, sd, uv, layer, gx, gy).b;
	let b = textureSampleGrad(td, sd, uv.yx * 0.37 + 0.31, layer, gx.yx * 0.37, gy.yx * 0.37).b;
	return (a + b - 0.66) / 0.19;
}

/** Open ground between the grass: gravelly earth, stony earth, black sand by district,
 * moss where it is damp. Returns colour + cover, and the ground-plane bump in n. */
struct GsSoil { col: vec3<f32>, k: f32, n: vec2<f32> };
fn gsSoil(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, field: f32, moist: f32, viewZ: f32) -> GsSoil {
	var r: GsSoil;
	let t = GS_SOIL_TILE;
	let near = 1.0 - smoothstep(60.0, 220.0, viewZ);
	let e = gsHex(ta, sa, td, sd, p * t.x, gx * t.x, gy * t.x, GS_EARTH);
	var col = e.a * GS_EARTH_T;
	var d = e.d;
	// the lie of the ground, 26 m a repeat: every border below follows its lumps, near and
	// far, so no two kinds of ground meet in a smooth curve
	let w = t.y * 0.18;
	let lie = gsHex(ta, sa, td, sd, p * w, gx * w, gy * w, GS_STONY);
	let lump = clamp((lie.d.z - 0.38) / 0.18, -1.5, 1.8) + (d.z - 0.47) * 3.0 * near;
	let soil = smoothstep(GS_SOIL_EDGE.x, GS_SOIL_EDGE.y, field + lump * 0.085);
	let nStone = gsNoise(p / 13.0 + 4.2) * 0.6 + gsNoise(p / 41.0 + 8.8) * 0.4;
	let nSand = gsNoise(p / 110.0 + 21.0) * 0.45 + gsNoise(p / 17.0 + 2.6) * 0.55;
	let wSand = smoothstep(0.61, 0.67, nSand - lump * 0.05);
	if (wSand > 0.0) {
		let c = gsHex(ta, sa, td, sd, p * t.z, gx * t.z, gy * t.z, GS_SAND);
		col = mix(col, c.a * GS_SAND_T, wSand);
		d = mix(d, vec3(c.d.xy, 0.4 + (c.d.z - 0.62)), wSand);
	}
	let sStone = nStone + lump * 0.09;
	if (sStone > 0.44) {
		let c = gsHex(ta, sa, td, sd, p * t.y, gx * t.y, gy * t.y, GS_STONY);
		let b = smoothstep(0.46, 0.58, sStone + (c.d.z - 0.36) * 0.5 * near);
		col = mix(col, c.a * mix(GS_STONY_T, GS_STONY_T * 0.62, wSand), b);
		d = mix(d, c.d, b);
	}
	// dry earth shrinks into plates: the gaps between the scan's blocks are the cracks
	let wCrack = smoothstep(0.55, 0.68, gsNoise(p / 19.0 + 40.0)) * (1.0 - smoothstep(0.25, 0.45, moist)) * (1.0 - wSand) * (1.0 - smoothstep(18.0, 60.0, viewZ));
	if (wCrack > 0.0) {
		let c = gsHex(ta, sa, td, sd, p * GS_CRACK, gx * GS_CRACK, gy * GS_CRACK, GS_SLAB);
		let gap = 1.0 - smoothstep(0.14, 0.24, c.d.z);
		col = mix(col, vec3(gsLum(col)) * vec3(1.35, 1.12, 0.9), wCrack * 0.6) * (1.0 - 0.72 * gap * wCrack);
		d = vec3(d.xy + c.d.xy * wCrack * 0.8, d.z - gap * wCrack * 0.3);
	}
	// moss and litter: the whole fringe under the turf's edge, and damp open ground
	let fringe = 1.0 - smoothstep(0.35, 0.8, soil);
	let sMoss = moist * 0.9 + fringe * 0.55 + (gsNoise(p / 7.0 + 17.0) - 0.5) * 0.4 - lump * 0.10;
	if (sMoss > 0.42) {
		let c = gsHex(ta, sa, td, sd, p * t.w, gx * t.w, gy * t.w, GS_MOSS);
		let b = smoothstep(0.44, 0.64, sMoss + (c.d.z - 0.6) * 0.3 * near);
		// the scan's own hue is orange: keep a third of it, then colour litter or moss
		let grain = mix(vec3(gsLum(c.a)), c.a, 0.35);
		let green = mix(GS_LITTER_T, GS_MOSS_T, smoothstep(0.2, 0.42, moist));
		col = mix(col, grain * green, b);
		d = mix(d, c.d, b);
	}
	// the big scan carries the light and dark of the ground where the small ones have
	// blurred to one tone, from about 15 m on
	let tone = pow(clamp(gsLum(lie.a) / 0.155, 0.3, 2.2), 1.35);
	col *= mix(tone, 1.0, (1.0 - smoothstep(6.0, 40.0, viewZ)) * 0.65);
	r.k = smoothstep(0.02, 0.35, soil);
	// shade under the turf's lip, only where a walker sees the lip
	r.col = col * mix(1.0, mix(0.62, 1.0, smoothstep(0.1, 0.6, soil)), 1.0 - smoothstep(8.0, 30.0, viewZ));
	r.n = d.xy * GS_SOIL_BUMP + lie.d.xy * mix(1.3, 0.5, 1.0 - smoothstep(6.0, 40.0, viewZ));
	return r;
}

/** How bare a slope is (> 0 = rock or stones, < 0 = turf). Shared by the paint and the
 * blades (groundLedge.wgsl), so grass stands on the ledges and never on the stone. */
fn gsBare(slopeDeg: f32, crag: f32, h2: f32, big: f32, moist: f32, drain: f32) -> f32 {
	return (slopeDeg - GS_BARE_DEG) * 0.055 + crag * 0.9 + h2 * 0.32 + (big - 0.5) * 1.8
		- (moist - 0.4) * 1.3 - drain * 0.8;
}

/** The slope's own plane, metres: across = z (wz 0) or x (wz 1), up = height undone of the
 * slope's stretch, dipping and bending like real beds. */
fn gsFace(world: vec3<f32>, wz: f32) -> vec2<f32> {
	let bend = (gsNoise(world.xz / 95.0 + 31.0) - 0.5) * 26.0;
	let across = select(world.z, world.x, wz > 0.5);
	return vec2(across, world.y * 1.5 + across * GS_DIP + bend);
}

/** gsHex's height alone, nearest cell, fixed mip. */
fn gsHexLod(td: texture_2d_array<f32>, sd: sampler, uv: vec2<f32>, layer: i32, lod: f32) -> f32 {
	let q = uv * 1.35;
	let st = vec2(q.x - 0.57735027 * q.y, 1.15470054 * q.y);
	let b = floor(st);
	let f = st - b;
	let t = 1.0 - f.x - f.y;
	var c = b;
	if (t > 0.0) {
		if (f.y > t && f.y > f.x) { c = b + vec2(0.0, 1.0); }
		else if (f.x > t) { c = b + vec2(1.0, 0.0); }
	} else {
		c = b + vec2(1.0, 1.0);
		if (1.0 - f.y > -t && 1.0 - f.y > 1.0 - f.x) { c = b + vec2(1.0, 0.0); }
		else if (1.0 - f.x > -t) { c = b + vec2(0.0, 1.0); }
	}
	return textureSampleLevel(td, sd, uv + gsHash(c), layer, lod).b;
}
