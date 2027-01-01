// rillColour.wgsl - the ground's colour on a gully slope. `rill`: slope (xy), metres below the ground round a point
// (ribs below 0), share of bare edge; `groove`: height 0..1
// and share of the thin grooves, share of washed ash, how dry ribs are here.
// A rib's green dries out (rock and sand stay) as the land paint says near the eye (world/earth/groundWindow.ts RIB),
// whose points lie too far apart to tell a rib from a cut. A bed sees less sky, stays damp and fills with bushes.
// One function on purpose: `col` is the whole ground, and a node used twice would compute it twice.
fn rillColour(col: vec3<f32>, rill: vec4<f32>, groove: vec4<f32>, wood: f32, viewZ: f32, dry: vec3<f32>, bare: vec3<f32>) -> vec3<f32> {
	if (rill.z == 0.0) { return col; }
	let green = smoothstep(0.03, 0.25, (col.y - col.x) / max(col.y, 0.001));
	let rib = min(1.0, groove.w) * smoothstep(0.0, 0.9, -rill.z) * smoothstep(60.0, 300.0, viewZ) * (1.0 - smoothstep(0.3, 0.6, wood));
	let turf = col * mix(vec3(1.0), dry, 0.5 * rib * green) * mix(vec3(1.0), vec3(0.8, 0.85, 0.78), smoothstep(0.2, 3.5, rill.z));
	// the ground's own light and dark stays on all of it
	let grain = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)) / 0.058, 0.5, 1.7);
	// washed ash: pale on the ribs, dark in the cuts
	let grown = mix(turf, bare * mix(1.0, 1.3, smoothstep(2.0, -1.5, rill.z)) * grain, 0.8 * groove.z);
	return mix(grown, bare * mix(1.0, grain, 0.6), 0.85 * rill.w) * mix(1.0, 0.82 + 0.36 * groove.x, groove.y);
}
