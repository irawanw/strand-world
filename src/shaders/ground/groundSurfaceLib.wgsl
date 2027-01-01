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
/** Barycentric weights and cells of the hex grid (not sharpened). */
struct GsCells { w: vec3<f32>, a: vec2<f32>, b: vec2<f32>, c: vec2<f32> };
fn gsCells(uv: vec2<f32>) -> GsCells {
	let q = uv * 1.35;
	let st = vec2(q.x - 0.57735027 * q.y, 1.15470054 * q.y);
	let b = floor(st);
	let f = st - b;
	let t = 1.0 - f.x - f.y;
	let up = t > 0.0;
	var r: GsCells;
	r.w = select(vec3(-t, 1.0 - f.y, 1.0 - f.x), vec3(t, f.y, f.x), up);
	r.a = gsHash(select(b + vec2(1.0, 1.0), b, up));
	r.b = gsHash(select(b + vec2(1.0, 0.0), b + vec2(0.0, 1.0), up));
	r.c = gsHash(select(b + vec2(0.0, 1.0), b + vec2(1.0, 0.0), up));
	return r;
}
/** Where cells meet the higher stone wins, so no stone is cut in half or half transparent. */
fn gsStoneW(w: vec3<f32>, h: vec3<f32>) -> vec3<f32> {
	let v = w + h * 0.7 * smoothstep(vec3(0.15), vec3(0.4), w);
	let r = max(v - (max(v.x, max(v.y, v.z)) - 0.06), vec3(0.0)) * step(vec3(0.15), w);
	return r / (r.x + r.y + r.z);
}
/** A baked stone tile (tools/bake_ground_stones.py) without a visible repeat. */
fn gsStones(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, layer: i32) -> GsTex {
	let g = gsCells(uv);
	var x = vec3(0.0);
	var y = vec3(0.0);
	var z = vec3(0.0);
	if (g.w.x > 0.15) { x = textureSampleGrad(td, sd, uv + g.a, layer, gx, gy).rgb; }
	if (g.w.y > 0.15) { y = textureSampleGrad(td, sd, uv + g.b, layer, gx, gy).rgb; }
	if (g.w.z > 0.15) { z = textureSampleGrad(td, sd, uv + g.c, layer, gx, gy).rgb; }
	let w = gsStoneW(g.w, vec3(x.z, y.z, z.z));
	var a = vec3(0.0);
	if (w.x > 0.0) { a += w.x * textureSampleGrad(ta, sa, uv + g.a, layer, gx, gy).rgb; }
	if (w.y > 0.0) { a += w.y * textureSampleGrad(ta, sa, uv + g.b, layer, gx, gy).rgb; }
	if (w.z > 0.0) { a += w.z * textureSampleGrad(ta, sa, uv + g.c, layer, gx, gy).rgb; }
	let d = x * w.x + y * w.y + z * w.z;
	var r: GsTex;
	r.a = pow(a, vec3(2.2));
	r.d = vec3(d.x * 2.0 - 1.0, 1.0 - d.y * 2.0, d.z);
	return r;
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

/** A cell's own rotation. */
fn gsTurn(cell: vec2<f32>, turn: f32) -> mat2x2<f32> {
	let a = (fract(cell.x * 7.31 + cell.y * 3.17) * 2.0 - 1.0) * turn;
	return mat2x2<f32>(cos(a), sin(a), -sin(a), cos(a));
}
/** How far the cells of a slope's rock turn: beds dip this way and that, lava has no way up. */
fn gsRockTurn(bedded: f32) -> f32 { return mix(3.14159, 0.5, bedded); }
/** gsHex with every cell turned by its own angle, up to `turn` radians either way: blocks of a scan laid the same way
 * up in every cell line up in courses, like a brick wall. */
fn gsHexTurn(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, layer: i32, colour: bool, turn: f32) -> GsTex {
	let g = gsCells(uv);
	var w = g.w * g.w * g.w;
	w = w * w;
	w = max(w / (w.x + w.y + w.z) - 0.07, vec3(0.0));
	w = w / (w.x + w.y + w.z);
	var r: GsTex;
	for (var k = 0; k < 3; k++) {
		if (w[k] <= 0.0) { continue; }
		let cell = select(select(g.c, g.b, k == 1), g.a, k == 0);
		let m = gsTurn(cell, turn);
		let o = m * uv + cell;
		let x = m * gx;
		let y = m * gy;
		if (colour) { r.a += w[k] * textureSampleGrad(ta, sa, o, layer, x, y).rgb; }
		let d = textureSampleGrad(td, sd, o, layer, x, y).rgb;
		r.d += w[k] * vec3(vec2(d.x * 2.0 - 1.0, 1.0 - d.y * 2.0) * m, d.z); // v * m turns the bump back
	}
	r.a = pow(r.a, vec3(2.2));
	return r;
}

/** Height only, two taps at two unrelated sizes: the lie of whole crags. */
fn gsCrag(td: texture_2d_array<f32>, sd: sampler, uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, rock: vec4<f32>) -> f32 {
	let layer = i32(rock.x);
	let a = textureSampleGrad(td, sd, uv, layer, gx, gy).b;
	let b = textureSampleGrad(td, sd, uv.yx * 0.37 + 0.31, layer, gx.yx * 0.37, gy.yx * 0.37).b;
	return (a + b - 2.0 * rock.y) / (1.46 * rock.z);
}

/** Open ground between the grass: gravelly earth, stony earth, black sand by district,
 * moss where it is damp. Returns colour + cover, and the ground-plane bump in n. */
struct GsSoil { col: vec3<f32>, k: f32, n: vec2<f32> };
fn gsSoil(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, field: f32, moist: f32, viewZ: f32) -> GsSoil {
	var r: GsSoil;
	let t = GS_SOIL_TILE;
	let near = 1.0 - smoothstep(60.0, 220.0, viewZ);
	let e = gsStones(ta, sa, td, sd, p * t.x, gx * t.x, gy * t.x, GS_EARTH);
	var col = e.a * GS_EARTH_T;
	var d = e.d;
	// the lie of the ground, 26 m a repeat: every border below follows its lumps, near and
	// far, so no two kinds of ground meet in a smooth curve
	let w = GS_LIE_TILE;
	let lie = gsHex(ta, sa, td, sd, p * w, gx * w, gy * w, GS_LIE);
	let lump = clamp((lie.d.z - 0.38) / 0.18, -1.5, 1.8) + (d.z - 0.14) * 4.6 * near;
	let soil = smoothstep(GS_SOIL_EDGE.x, GS_SOIL_EDGE.y, field + lump * 0.085);
	let nStone = gsNoise(p / 13.0 + 4.2) * 0.6 + gsNoise(p / 41.0 + 8.8) * 0.4;
	let nSand = gsNoise(p / 110.0 + 21.0) * 0.45 + gsNoise(p / 17.0 + 2.6) * 0.55;
	let wSand = smoothstep(0.61, 0.67, nSand - lump * 0.05);
	if (wSand > 0.0) {
		let c = gsHex(ta, sa, td, sd, p * t.z, gx * t.z, gy * t.z, GS_SAND);
		col = mix(col, c.a * GS_SAND_T, wSand);
		d = mix(d, vec3(c.d.xy, 0.14 + (c.d.z - 0.62) * 0.5), wSand);
	}
	let sStone = nStone + lump * 0.09;
	if (sStone > 0.44) {
		let c = gsStones(ta, sa, td, sd, p * t.y, gx * t.y, gy * t.y, GS_STONY);
		let b = smoothstep(0.46, 0.58, sStone + (c.d.z - d.z - 0.1) * 0.6 * near);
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
	// moss grows where water stays: it rises from the lowest ground between the stones, the damper the higher,
	// and leaves every stone's top bare (user 12-31: "same concept as rock")
	// (never from `soil`: its border follows the cracks of a scan metres wide, straight green stripes)
	let patchy = gsNoise(p / 2.9 + 17.0) * 0.6 + gsNoise(p / 0.8 + 5.0) * 0.4 - 0.5;
	let damp = smoothstep(GS_WET.x, GS_WET.y, moist) * GS_MOSS_RULE.y + patchy * GS_MOSS_RULE.z;
	let rise = clamp(damp, 0.0, 1.0) * GS_MOSS_RULE.x - mix(0.15, d.z, near);
	if (rise > -0.05) {
		let c = gsHex(ta, sa, td, sd, p * t.w, gx * t.w, gy * t.w, GS_MOSS);
		let b = smoothstep(-0.012, 0.03, rise + (c.d.z - 0.5) * 0.07 * near);
		col = mix(col, mix(GS_MOSS_LO, GS_MOSS_HI, c.a.x) * (0.45 + 1.1 * c.d.z), b);
		d = mix(d, vec3(c.d.xy, d.z), b);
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

/** Share of the z facing (0..1) from the z share of a slope's direction. */
fn gsFacing(z: f32) -> f32 { return smoothstep(0.38, 0.62, z); }

/** The slope's own plane, metres: across = z (wz 0) or x (wz 1), up = height undone of the
 * slope's stretch, dipping and bending like real beds. */
fn gsFace(world: vec3<f32>, wz: f32) -> vec2<f32> {
	let bend = (gsNoise(world.xz / 95.0 + 31.0) - 0.5) * 26.0;
	let across = select(world.z, world.x, wz > 0.5);
	return vec2(across, world.y * 1.5 + across * GS_DIP + bend);
}

/** gsHexTurn's height alone, nearest cell, fixed mip. */
fn gsHexLod(td: texture_2d_array<f32>, sd: sampler, uv: vec2<f32>, layer: i32, lod: f32, turn: f32) -> f32 {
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
	let cell = gsHash(c);
	return textureSampleLevel(td, sd, gsTurn(cell, turn) * uv + cell, layer, lod).b;
}

/** Open volcanic sand: brown old sand, near-black fresh ash (`dark` 0..1); `c` = the place's colours. No part repeats:
 * the scan is laid in random pieces, everything larger is laid by wind and water over the world's own noise. */
fn gsAsh(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, share: f32, dark: f32, c: mat3x3<f32>, viewZ: f32) -> GsSoil {
	var r: GsSoil;
	let w = GS_LIE_TILE;
	let wideLie = smoothstep(400.0, 1400.0, viewZ);
	var lie: GsTex;
	lie.d = vec3(0.0, 0.0, 0.38);
	lie.a = vec3(0.155);
	// only the ragged rim and the far view read it
	if (share < 0.8 || wideLie > 0.0) { lie = gsHex(ta, sa, td, sd, p * w, gx * w, gy * w, GS_LIE); }
	let mid = gsNoise(p / 46.0 + 3.3) * 0.65 + gsNoise(p / 11.0 + 7.1) * 0.35;
	r.k = smoothstep(0.25, 0.85, share * 1.5 + (lie.d.z - 0.38) * 0.5 + (mid - 0.5) * 0.45);
	let sheet = gsNoise(p / 260.0 + 12.0) * 0.6 + mid * 0.4;
	let old = mix(c[0], c[1], smoothstep(0.25, 0.75, sheet));
	// wind sorts the ash: paler dust in long thin sheets over the black
	let fresh = c[2] * mix(0.85, 1.7, smoothstep(0.5, 0.85, sheet));
	var col = mix(old, fresh, smoothstep(0.1, 0.9, dark + (mid - 0.5) * 0.9 * (1.0 - abs(dark * 2.0 - 1.0))));
	let close = 1.0 - smoothstep(20.0, 55.0, viewZ);
	let t = GS_ASH_TILE;
	var g: GsTex;
	g.a = vec3(GS_ASH_GRAIN_LUM);
	if (close > 0.0) { g = gsHex(ta, sa, td, sd, p * t, gx * t, gy * t, GS_ASH_GRAIN); }
	col *= mix(1.0, clamp(gsLum(g.a) / GS_ASH_GRAIN_LUM, 0.5, 1.7), close * 0.7);
	// the scan read very large is the lie of the land from far off; nearer, its stones would be paving
	col *= pow(clamp(gsLum(lie.a) / 0.155, 0.4, 1.9), 0.3 * wideLie);
	// between foot and horizon the same grain again, 38 m wide: drifts and washed-out ground, sharp at any height;
	// the lie of the land takes over where it gets too small to see
	let far = smoothstep(25.0, 90.0, viewZ) * (1.0 - smoothstep(1000.0, 1800.0, viewZ));
	var drift: GsTex;
	drift.a = vec3(GS_ASH_GRAIN_LUM);
	if (far > 0.0) { drift = gsHex(ta, sa, td, sd, p / 38.0, gx / 38.0, gy / 38.0, GS_ASH_GRAIN); }
	col *= mix(1.0, pow(clamp(gsLum(drift.a) / GS_ASH_GRAIN_LUM, 0.45, 1.9), 0.8), far);
	// wind ripples: small broken fields, each with its own width and strength, most of the sand without
	let calm = 1.0 - smoothstep(8.0, 26.0, viewZ);
	var blown = 0.0;
	if (calm > 0.0) { blown = calm * smoothstep(0.52, 0.72, gsNoise(p / 14.0 + 51.0)) * smoothstep(0.2, 0.62, gsNoise(p / 2.1 + 17.0)); }
	var rip = vec2(0.0);
	if (blown > 0.0) {
		let bend = (gsNoise(p / 1.3) - 0.5) * 0.5 + (gsNoise(p / 4.1 + 4.0) - 0.5) * 2.4 + (gsNoise(p / 15.0 + 9.0) - 0.5) * 13.0;
		let a = 6.2831853 * (dot(p, vec2(0.82, 0.57)) + bend) / 0.23;
		// a long windward back, a short lee
		let crest = sin(a + 0.55 * sin(a));
		rip = vec2(0.82, 0.57) * cos(a) * 0.14 * blown;
		col *= 1.0 + 0.06 * crest * blown;
	}
	r.col = col;
	r.n = g.d.xy * 0.5 * close + lie.d.xy * 0.3 * wideLie + drift.d.xy * 0.35 * far + rip;
	return r;
}
