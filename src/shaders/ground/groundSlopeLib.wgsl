// groundSlopeLib.wgsl - the stages of groundSurface.wgsl's steep ground (see its header in
// render/tsl/groundSurfaceTsl.ts). Order: slopeFace -> slopeCover -> slopeColour/slopeNormal.

/** The two level-bedded scans on the slope's own plane, blended over the two facings. */
struct SlopeFace {
	near: f32, wz: f32,
	h1: f32, h2: f32,   // height of blocks / benches, about -1.5..2
	rk1: f32, rk2: f32, // 1 on stone, 0 on the green between
	l1: f32, l2: f32,   // relative brightness
	n1: vec2<f32>, n2: vec2<f32>,
	p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, // the stronger facing's plane, metres
};

fn slopeDerive(d: vec3<f32>, wz: f32) -> vec2<f32> {
	let across = select(d.z, d.x, wz > 0.5);
	return vec2(across, d.y * 1.5 + across * GS_DIP);
}

fn slopeRock(a: vec3<f32>) -> f32 {
	return smoothstep(0.08, 0.26, (a.r - a.g) / max(a.r + a.g, 1e-4));
}

fn slopeFace(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	world: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>, n: vec3<f32>, viewZ: f32, rock: vec4<f32>, bedded: f32) -> SlopeFace {
	let scan = i32(rock.x); // the place's rock: scan, mean height, spread, mean luminance
	var o: SlopeFace;
	let ax = n.x * n.x;
	let az = n.z * n.z;
	o.wz = gsFacing(az / max(ax + az, 1e-5));
	o.near = 1.0 - smoothstep(GS_NEAR.x, GS_NEAR.y, viewZ);
	let bench = smoothstep(50.0, 110.0, viewZ); // the bench scan's colour, needed from afar
	let turn = gsRockTurn(bedded);
	var s1: GsTex;
	var s2: GsTex;
	for (var k = 0; k < 2; k++) {
		let w = select(1.0 - o.wz, o.wz, k == 1);
		if (w <= 0.0) { continue; }
		let p = gsFace(world, f32(k));
		let gx = slopeDerive(dx, f32(k));
		let gy = slopeDerive(dy, f32(k));
		if (w >= 0.5) { o.p = p; o.gx = gx; o.gy = gy; }
		let b = gsHexTurn(ta, sa, td, sd, p / GS_BENCH_M, gx / GS_BENCH_M, gy / GS_BENCH_M, scan, bench > 0.0, turn);
		s2.a += b.a * w;
		s2.d += b.d * w;
		if (o.near > 0.0) {
			let c = gsHexTurn(ta, sa, td, sd, p / GS_SLAB_M, gx / GS_SLAB_M, gy / GS_SLAB_M, scan, true, turn);
			s1.a += c.a * w;
			s1.d += c.d * w;
		}
	}
	o.h2 = (s2.d.z - rock.y) / rock.z;
	o.h1 = (s1.d.z - rock.y) / rock.z * o.near;
	o.rk2 = mix(0.72, mix(1.0, slopeRock(s2.a), bedded), bench);
	o.rk1 = mix(1.0, slopeRock(s1.a), o.near * bedded);
	o.l2 = mix(1.0, clamp(gsLum(s2.a) / rock.w, 0.25, 2.2), bench);
	o.l1 = mix(1.0, clamp(gsLum(s1.a) / rock.w, 0.25, 2.2), o.near);
	o.n1 = s1.d.xy * o.near;
	o.n2 = s2.d.xy;
	return o;
}

/** Loose stones seen from above: x = relative brightness, y = height, zw = bump. */
fn slopeDebris(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, viewZ: f32) -> vec4<f32> {
	let show = 1.0 - smoothstep(90.0, 260.0, viewZ);
	if (show <= 0.0) { return vec4(1.0, 0.0, 0.0, 0.0); }
	let c = gsStones(ta, sa, td, sd, p / GS_DEBRIS_M, gx / GS_DEBRIS_M, gy / GS_DEBRIS_M, GS_DEBRIS);
	return vec4(mix(1.0, clamp(gsLum(c.a) / 0.155, 0.2, 2.4), show), (c.d.z - 0.24) / 0.15 * show, c.d.xy * show);
}

/** Close grain (a 12 m scan alone is a blur at arm's length): x = brightness, yz = bump. */
fn slopeGrain(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	f: SlopeFace, p: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, turf: bool, viewZ: f32) -> vec3<f32> {
	let show = 1.0 - smoothstep(12.0, 45.0, viewZ);
	if (show <= 0.0) { return vec3(1.0, 0.0, 0.0); }
	let t = GS_GRAIN;
	let c = gsHex(ta, sa, td, sd, select(f.p, p, turf) * t, select(f.gx, gx, turf) * t,
		select(f.gy, gy, turf) * t, select(GS_ROCK_GRAIN, GS_TURF_GRAIN, turf));
	let lum = clamp(gsLum(c.a) / select(GS_GRAIN_LUM.x, GS_GRAIN_LUM.y, turf), 0.35, 2.0);
	return vec3(mix(1.0, lum, show), c.d.xy * show);
}

/** Crag field on the slope's plane: which parts of a face are rock at all. Both facings count where the
 * slope turns from one to the other: taking the stronger one cut rock from turf in a straight line there. */
fn slopeCrag(td: texture_2d_array<f32>, sd: sampler, world: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>, wz: f32, rock: vec4<f32>) -> f32 {
	var c = 0.0;
	for (var k = 0; k < 2; k++) {
		let w = select(1.0 - wz, wz, k == 1);
		if (w <= 0.0) { continue; }
		c += w * gsCrag(td, sd, gsFace(world, f32(k)) * GS_CRAG, slopeDerive(dx, f32(k)) * GS_CRAG, slopeDerive(dy, f32(k)) * GS_CRAG, rock);
	}
	return c;
}
