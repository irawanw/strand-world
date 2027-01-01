// groundSurface.wgsl - soil, rock and ledge turf over the splat's ground (called by groundMain.wgsl).
fn groundCover(ta: texture_2d_array<f32>, sa: sampler, td: texture_2d_array<f32>, sd: sampler,
	world: vec3<f32>, n: vec3<f32>, slopeDeg: f32, moist: f32, drain: f32, curv: f32,
	soil: f32, viewZ: f32, eyePos: vec3<f32>, sun: vec3<f32>, dx: vec3<f32>, dy: vec3<f32>, rock: vec4<f32>, place: vec4<f32>) -> mat4x4<f32> {
	var res = mat4x4<f32>(vec4(0.0), vec4(n, 0.9), vec4(0.0), vec4(0.0));
	let toEye = eyePos - world;
	let dist = length(toEye);
	let eye = toEye / dist;
	if (soil > GS_SOIL_EDGE.x - 0.15) {
		let pl = gsParallax(td, sd, world.xz, dx.xz, dy.xz, eye, sun, dist, n, false);
		let o = gsSoil(ta, sa, td, sd, world.xz + pl.xy, dx.xz, dy.xz, soil, moist, viewZ);
		res[0] = vec4(o.col * pl.z, o.k);
		res[1] = vec4(normalize(n + vec3(o.n.x, 0.0, o.n.y)), 0.92);
	}
	if (slopeDeg < 13.0) { return res; }

	let f = slopeFace(ta, sa, td, sd, world, dx, dy, n, viewZ, rock, place.z);
	let crag = slopeCrag(td, sd, world, dx, dy, f.wz, rock);
	let big = gsNoise(world.xz / 170.0);
	let mid = gsNoise(world.xz / 47.0 + 9.7);

	// what covers the slope: rock on ribs and steep faces, loose stones below them, grass
	// where it is gentler, damp, or a hollow
	let bare = gsBare(slopeDeg - place.y, crag, f.h2, big, moist, drain);
	let solid = (slopeDeg - place.y - GS_SOLID_DEG) * 0.07 + crag * 0.75 + f.h2 * 0.35 + (mid - 0.5) * 1.9 + curv * 0.4 - drain * 0.6;
	// loose stones show only where the ground is bare and not solid rock: elsewhere no read
	var loose = vec4(1.0, 0.0, 0.0, 0.0);
	var stoneLit = 1.0;
	if (solid < 0.35 && bare > -0.9) {
		let pl = gsParallax(td, sd, world.xz, dx.xz, dy.xz, eye, sun, dist, n, true);
		stoneLit = pl.z;
		loose = slopeDebris(ta, sa, td, sd, world.xz + pl.xy, dx.xz, dy.xz, viewZ);
	}
	let close = 1.0 - smoothstep(12.0, 40.0, viewZ);
	// the bare ground ends in single stones, fewer and fewer into the turf: a sharp end left blurred green blobs
	let strays = smoothstep(0.0, 0.35, loose.y * 0.55 + bare * 2.2 + 0.25) * close;
	let isBare = max(smoothstep(-0.14, 0.14, bare + f.h1 * 0.10 + loose.y * 0.05), strays);
	// past the slope soil can lie on, what is not rock is ledge turf
	let k = max(isBare, smoothstep(25.0, 33.0, slopeDeg + f.h2 * 2.0));
	if (k <= 0.0) { return res; }
	let kRock = smoothstep(-0.10, 0.10, solid + (f.h1 - loose.y) * 0.08);
	let ledge = (1.0 - f.rk2) * 0.45 + (1.0 - f.rk1) * 0.35 + (0.35 - bare) * 0.55 + (mid - 0.5) * 0.5 - f.h2 * 0.15
		+ f.n2.y * 1.1 + f.n1.y * 0.5; // turf lies on top of the layers
	// turf on a stony bank comes up between the stones, it does not lie over them
	let poke = smoothstep(-0.35, 0.25, loose.y) * close * isBare;
	let kGrass = max(1.0 - isBare, smoothstep(0.42, 0.62, ledge) * (1.0 - smoothstep(50.0, 62.0, slopeDeg)) * (1.0 - poke));
	let grain = slopeGrain(ta, sa, td, sd, f, world.xz, dx.xz, dy.xz, kGrass > 0.5, viewZ);

	let tone = mix(GS_ROCK_GREY, GS_ROCK_TAN, smoothstep(0.35, 0.7, gsNoise(world.xz / 230.0 + 5.0)));
	let stone0 = tone * mix(1.0, f.l1, 0.6) * mix(1.0, f.l2, 0.7) * clamp(1.0 + crag * 0.16, 0.6, 1.4) * mix(1.0, grain.x, 0.85);
	let stones = mix(GS_DEBRIS_COL, tone, 0.35) * stoneLit * loose.x * mix(1.0, f.l2, 0.25);
	// clumps of herbs and grass in several greens, not one lawn
	let clump = gsNoise(world.xz / 5.0) * 0.5 + gsNoise(world.xz / 1.7 + 6.0) * 0.3 * f.near + mid * 0.35;
	var turf = mix(GS_TURF_A, GS_TURF_B, smoothstep(0.25, 0.85, clump + f.h2 * 0.08)) * mix(1.0, f.l2, 0.3) * grain.x * grain.x;
	let sod = kGrass * smoothstep(10.0, 45.0, viewZ); // beyond the blades: turf seen from above
	if (sod > 0.01) {
		let t = GS_MEADOW_TILE.x;
		let c = gsHex(ta, sa, td, sd, world.xz * t, dx.xz * t, dy.xz * t, GS_MEADOW);
		turf *= mix(1.0, pow(clamp(gsLum(c.a) / 0.131, 0.25, 2.4), GS_MEADOW_GAIN.x), sod);
	}
	// hollows between blocks are dark: this is the depth the eye reads
	let cav = mix(1.0, mix(0.3, 1.0, smoothstep(-1.6, 0.2, f.h1)), f.near * kRock) * mix(0.5, 1.0, smoothstep(-1.5, 0.3, f.h2));
	// a face that leans out over the one below is dark and damp
	let under = 1.0 - 0.62 * smoothstep(0.02, 0.26, -f.n2.y) * (0.35 + 0.65 * kRock);
	let col = mix(mix(stones, stone0, kRock) * cav * under, turf, kGrass);

	// normals: blocks and benches bend the light along the slope, stones on the ground plane
	let side = mix(vec3(0.0, 0.0, 1.0), vec3(1.0, 0.0, 0.0), f.wz);
	let up = normalize(vec3(0.0, 1.0, 0.0) - n * n.y + vec3(0.0, 1e-4, 0.0));
	let bench = (side * f.n2.x + up * f.n2.y) * GS_BUMP.y * (1.0 - 0.6 * kGrass);
	let block = (side * f.n1.x + up * f.n1.y) * GS_BUMP.x * kRock * (1.0 - kGrass);
	let stone = vec3(loose.z, 0.0, loose.w) * GS_BUMP.z * (1.0 - kRock) * (1.0 - kGrass);
	let nn = normalize(n + bench + block + stone + (side * grain.y + up * grain.z) * 0.8);
	// lay the slope's cover over the soil below it
	let kAll = k + res[0].w * (1.0 - k);
	let over = k / max(kAll, 1e-4);
	res[0] = vec4(mix(res[0].xyz, col, over), kAll);
	res[1] = vec4(normalize(mix(res[1].xyz, nn, over)), 0.88);
	return res;
}
