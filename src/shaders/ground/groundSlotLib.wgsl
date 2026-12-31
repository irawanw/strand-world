// groundSlotLib.wgsl - helpers of groundSlot.wgsl: groundLayers.glsl groundUv / groundSrgb.
struct SlotUv { uv: vec2<f32>, gx: vec2<f32>, gy: vec2<f32>, h: f32, flip: f32 };

fn slotLin(c: vec3<f32>) -> vec3<f32> {
	return select(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, c <= vec3(0.04045));
}

/** One of four 90 deg turns per tile, a mirror for `flipShare` of them; v -> turned v. */
fn slotTurn(v: vec2<f32>, h: f32, flip: f32) -> vec2<f32> {
	var q = v;
	if (h >= 0.75) { q = vec2(v.y, -v.x); }
	else if (h >= 0.5) { q = -v; }
	else if (h >= 0.25) { q = vec2(-v.y, v.x); }
	return vec2(q.x * flip, q.y);
}

/** A tile's stored bump as a world x/z tilt: green is image-up while v runs image-down, and
 * the tile's own turn and mirror are undone, so every tile is lit from the same side. */
fn slotBump(d: vec2<f32>, h: f32, flip: f32) -> vec2<f32> {
	let q = vec2((d.x * 2.0 - 1.0) * flip, 1.0 - d.y * 2.0);
	if (h >= 0.75) { return vec2(-q.y, q.x); }
	if (h >= 0.5) { return -q; }
	if (h >= 0.25) { return vec2(q.y, -q.x); }
	return q;
}

/** Per-tile turn + slow drift, with the exact derivatives of the turn (the turn jumps at
 * tile edges, so screen derivatives of the uv would be wrong there). */
fn slotUv(p: vec2<f32>, dx: vec2<f32>, dy: vec2<f32>, tile: f32, flipShare: f32) -> SlotUv {
	let cell = floor(p / tile);
	let h = rlHash(cell).x;
	let flip = select(1.0, -1.0, h >= 1.0 - flipShare);
	let drift = vec2(rlNoise(p / (tile * 5.0)), rlNoise(p / (tile * 5.0) + 17.31)) - 0.5;
	var o: SlotUv;
	o.uv = slotTurn(p - cell * tile, h, flip) / tile + drift * 0.24;
	o.gx = slotTurn(dx, h, flip) / tile;
	o.gy = slotTurn(dy, h, flip) / tile;
	o.h = h;
	o.flip = flip;
	return o;
}
