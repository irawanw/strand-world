// lighting.glsl - shared Lambert + hemisphere lighting term.
// Inputs: unit normal, albedo (linear), sun dir/color, sky/ground ambient.
// Output: lit linear color. Spaces: world. Invariant: no tone mapping here
// (renderer applies ACES). How to change safely: every material shares this
// function - test visual changes with npm run shots, not by forking it. The two
// variants take the scanned AO and roughness channels (lib/ground.glsl).
// Leaf translucency: the share of the key light a back-lit leaf passes on (albedo-weighted,
// on the far side of the card). ONE value for the tree mesh (tree.frag shadeTree) and its
// impostor (impostorLight.glsl impShadeTree), so the two can never drift apart.
const float VEG_LEAF_TRANSMIT = 0.35; // the /preview/ oak's value (user: preview shading reads best)
// Leaf balance, shared by the tree mesh (shadeTree) and its impostor (impShadeTree):
// VEG_LEAF_WRAP lifts the side facing away from the sun (wrap diffuse: up to this share of
// the key where n.l <= 0), VEG_LEAF_SPEC scales the sun highlight on leaves (bark keeps its own).
const float VEG_LEAF_WRAP = 0.0; // off: a lifted dark side flattened the crown
const float VEG_LEAF_SPEC = 1.0; // full sun highlight, as /preview/

vec3 hemiLambert(vec3 n, vec3 albedo, vec3 sunDir, vec3 sunColor, vec3 skyColor, vec3 groundColor) {
  float ndl = max(dot(n, sunDir), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 amb = mix(groundColor, skyColor, hemi);
  return albedo * (amb + sunColor * ndl);
}

// the scanned AO channel, spent on the AMBIENT term only - sunlight on a
// crease is still sunlight - so a crack darkens against the sky and the ground
// bounce but keeps its sunlit rim. ao = 1 reproduces hemiLambert exactly.
vec3 hemiLambertAO(vec3 n, vec3 albedo, vec3 sunDir, vec3 sunColor, vec3 skyColor,
                   vec3 groundColor, float ao) {
  float ndl = max(dot(n, sunDir), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 amb = mix(groundColor, skyColor, hemi) * clamp(ao, 0.0, 1.0);
  return albedo * (amb + sunColor * ndl);
}

// the scanned roughness, spent on the one specular a walking camera reads - a
// Blinn sun lobe whose width follows the map, plus the wet sheen asks for (a dry
// cliff must not glint, wet sand must). exponent mix(120,2) is the usual
// roughness-to-shininess ramp; the lobe is masked by both hemispheres, so a surface
// facing away from the sun or the camera cannot catch it, and the (1 - 0.5*rough)
// term is the energy a very rough surface loses.
vec3 sunSpec(vec3 n, vec3 viewDir, vec3 sunDir, vec3 sunColor, float rough, float wet) {
  float ndl = max(dot(n, sunDir), 0.0);
  float ndv = max(dot(n, viewDir), 0.0);
  if (ndl <= 0.0 || ndv <= 0.0) return vec3(0.0);
  float ndh = max(dot(n, normalize(viewDir + sunDir)), 0.0);
  float f = (0.04 + 0.36 * clamp(wet, 0.0, 1.0)) * (1.0 - 0.5 * clamp(rough, 0.0, 1.0));
  return sunColor * pow(ndh, mix(120.0, 2.0, clamp(rough, 0.0, 1.0))) * f * ndl * ndv;
}

// the SKY half of a wet surface's reflection. The reference renderer gets wet sand's
// mirror from an environment map; this one has no SSR until, so the hemisphere
// ambient the surface is already lit by stands in for it, with water's Fresnel (F0 0.02
// at IOR 1.333, Schlick's fifth power) rising toward grazing - which is exactly where a
// walking camera sees the swash. F90 falls with roughness (Lagarde & Dubois' F90 idea)
// because a film over rippled sand is a blurred mirror, not a clean one. Without this
// term "wet" only darkens the albedo, and the damp band reads as a black hole from a
// grazing eye (the shore_wet shot, 11-01).
vec3 skySpec(vec3 n, vec3 viewDir, vec3 skyColor, float rough, float wet) {
  float w = clamp(wet, 0.0, 1.0);
  if (w <= 0.0) return vec3(0.0);
  float ndv = max(dot(n, viewDir), 0.0);
  float f0 = 0.02 * w;
  float f90 = w * mix(0.9, 0.2, clamp(rough, 0.0, 1.0));
  return skyColor * (f0 + (f90 - f0) * pow(1.0 - ndv, 5.0));
}
