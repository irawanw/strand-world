// groundRill.wgsl - the rain gullies (world/earth/rills.ts) as the eye needs them: light, ribs, beds, thin grooves.
// Column 0: slope added to the ground (x, z), as far as the mesh there cannot carry it; metres a point lies below the
// ground round it (a gully's bed above 0, its ribs below); share of bare rib edge.
// Column 1: groove height 0..1, its share, share of washed ash, how dry ribs are here.
// `farAt`, `farK`: the far country's picture (layer 1): centre, 1 / span, m; how far it has come in, its reach.
// `see`: eye (xy) and how far from it gullies are drawn (z): new ground gets its own little by little.
// `ash`: share of bare ash. `at`: window centre (xy), 1 / its span, 0 = none; `n`: the mesh's normal; the mesh has a point every viewZ / 100 m.
fn groundRill(t: texture_2d_array<f32>, s: sampler, at: vec4<f32>, see: vec3<f32>, farAt: vec4<f32>, farK: vec2<f32>,
	p: vec3<f32>, n: vec3<f32>, viewZ: f32, ash: f32) -> mat4x4<f32> {
	var none = mat4x4<f32>();
	none[1] = vec4(0.5, 0.0, 0.0, 0.7);
	// past the fine window: the big gullies of the far country alone
	let gone = length(p.xz - see.xy) / max(see.z, 1.0);
	var wide = vec3(0.0);
	if (farAt.z > 0.0 && gone > 0.75) {
		let rim = 1.0 - smoothstep(0.88, 0.98, length(p.xz - farAt.xy) / max(farK.y, 1.0));
		wide = rlFar(t, s, farAt, p, viewZ) * farK.x * smoothstep(0.75, 1.0, gone) * rim;
	}
	none[0] = vec4(wide, 0.0);
	if (at.z <= 0.0) { return none; }
	let uv = (p.xz - at.xy) * at.z + 0.5;
	let out = gone;
	if (out >= 1.0 || max(abs(uv.x - 0.5), abs(uv.y - 0.5)) > 0.499) { return none; }
	let lod = max(0.0, log2(viewZ / 4700.0));
	let e = at.z * 5.0 * exp2(lod);
	let k = at.w * (1.0 - smoothstep(0.75, 1.0, out));
	let around = textureSampleLevel(t, s, uv, 0, max(3.0, lod + 2.0)).r;
	// open plains, half of the picture, end here
	if (around * at.w < 0.04) { return none; }
	// three points round the spot give its slope; the spot against them, whether it is an edge
	let a = textureSampleLevel(t, s, uv + vec2(e, 0.0), 0, lod).r;
	let b = textureSampleLevel(t, s, uv + vec2(-0.5, 0.8660254) * e, 0, lod).r;
	let c = textureSampleLevel(t, s, uv + vec2(-0.5, -0.8660254) * e, 0, lod).r;
	let own = textureSampleLevel(t, s, uv, 0, lod).r;
	let ring = (a + b + c) / 3.0;
	let bed = (ring * 0.5 + own * 0.5 - around) * k + wide.z;
	let tilt = vec2(2.0 * a - b - c, 1.7320508 * (b - c)) / (3.0 * e) * smoothstep(150.0, 800.0, viewZ) * k * at.z + wide.xy;
	let grade = length(n.xz) / max(n.y, 0.05);
	// loose ash is grooved on gentler slopes than turf
	let steep = smoothstep(mix(0.3, 0.1, ash), mix(0.6, 0.35, ash), grade) * smoothstep(0.3, 2.0, around * k);
	if (steep <= 0.0) { return mat4x4<f32>(vec4(tilt, bed, 0.0), none[1], vec4(0.0), vec4(0.0)); }
	// no two slopes alike: stretches of sharp bare ribs, others round and grown over; more where the cuts are deep
	let wild = smoothstep(0.4, 0.66, rlNoise(p.xz / 260.0 + 5.0) * 0.6 + min(1.0, around * k / 12.0) * 0.5);
	let seen = 1.0 - smoothstep(1400.0, 3600.0, viewZ);
	let g = rlGroove(p, n.xz, 1.0 - smoothstep(250.0, 800.0, viewZ));
	// no edge runs on evenly: every few dozen metres it is wider or narrower, worn soft or still sharp, or gone
	let here = rlNoise(p.xz / 34.0 + 19.0);
	let about = rlNoise(p.xz / 120.0 + 3.0);
	// the crest breaks into teeth along the grooves
	let ragged = (g.x - 0.5) * mix(2.0, 4.5, here) * seen + (rlNoise(p.xz / 11.0) - 0.5) * 1.6;
	let least = mix(0.75, 1.75, here);
	let edge = (1.0 - ash) * steep * smoothstep(least, least + mix(0.15, 1.1, about), ((ring - own) * k * 1.1 + ragged) * (0.35 + 0.65 * wild))
		* smoothstep(0.1, -0.9, bed)
		* mix(0.5, 1.0, smoothstep(0.25, 0.7, about + 0.5 * here - 0.25));
	// grass hides them; bare ground and ash show them
	let share = steep * seen * max(0.6 * edge, 0.8 * ash);
	// underfoot the mesh has its own shape and the sand its grain
	let far = mix(0.3, 1.0, smoothstep(25.0, 220.0, viewZ));
	let dryness = mix(0.7, 1.4 * smoothstep(0.2, 0.8, 0.6 * about + 0.4 * here), steep);
	return mat4x4<f32>(vec4(tilt - g.yz * 1.9 * share * far, bed, edge), vec4(g.x, share * far, ash * steep, dryness), vec4(0.0), vec4(0.0));
}
