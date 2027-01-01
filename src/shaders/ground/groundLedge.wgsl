fn groundLedge(td: texture_2d_array<f32>, sd: sampler, world: vec3<f32>, n: vec3<f32>, moist: f32, drain: f32, rock: vec4<f32>, place: vec4<f32>) -> f32 {
	let scan = i32(rock.x);
	// share of bare rock under a blade on a steep face: groundSurface.wgsl's own field, read
	// at a fixed mip (a vertex has no derivatives). 0 on gentle ground, for free.
	let slopeDeg = degrees(acos(clamp(n.y, -1.0, 1.0)));
	if (slopeDeg < 20.0) { return 0.0; }
	let wz = gsFacing((n.z * n.z) / max(n.x * n.x + n.z * n.z, 1e-5));
	var h2 = 0.0;
	var crag = 0.0;
	for (var k = 0; k < 2; k++) {
		let w = select(1.0 - wz, wz, k == 1);
		if (w <= 0.0) { continue; }
		let p = gsFace(world, f32(k));
		h2 += w * (gsHexLod(td, sd, p / GS_BENCH_M, scan, 2.0, gsRockTurn(place.z)) - rock.y) / rock.z;
		let c = p * GS_CRAG;
		crag += w * (textureSampleLevel(td, sd, c, scan, 1.0).b
			+ textureSampleLevel(td, sd, c.yx * 0.37 + 0.31, scan, 0.0).b - 2.0 * rock.y) / (1.46 * rock.z);
	}
	let bare = gsBare(slopeDeg - place.y, crag, h2, gsNoise(world.xz / 170.0), moist, drain);
	return smoothstep(-0.10, 0.18, bare);
}
