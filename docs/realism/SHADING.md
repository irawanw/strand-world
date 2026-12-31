# SHADING: the formulas, in GLSL, and where each already lives

Every lighting or surface term the checkpoints ask for is written here once. A brief says
"SHADING §4" and names the function; the code goes into the chunk the brief names. Colours
are LINEAR until the tone map; normals are unit world vectors; `l` = `uKeyDir` (toward the
light), `v` = unit vector from the point to the camera, `n` = unit normal.

## §1 The rig (exists: `render/light.ts`, `lib/vegLight.glsl`, `terrain/terrainLight.glsl`)

- `uSunDir`: astronomical sun direction (unit, toward the sun). `uKeyDir`: the key light
  (sun by day, moon by night). `uKeyColor`: key radiance x day factor. `uSkyColor`,
  `uGroundColor`: the hemisphere ambient halves. `uExposure`: tone-map exposure.
- The key at a point = `uKeyColor * (1 - cloudShadow) * cascadeShadow * horizonShade`
  (the last two are R1). Every plant gets it through `vegKeyLight(xz)`; the terrain builds
  it in `terrainLight`. ONE definition of "the light here" per frame, so materials agree.

## §2 Diffuse

Lambert: `ndl = max(dot(n, l), 0.0)`.

Half-Lambert (thin foliage, exists in `grass/bladeFragLight.glsl`): never black, keeps the
sun side bright: `hl = max(ndl * 0.5 + 0.5, 0.0); diffuse = hl * hl;`

Wrap with a parameter (use for leaves and petals, `w` 0.2-0.5 from config):
`diffuse = clamp((ndl + w) / (1.0 + w), 0.0, 1.0);`

Hemisphere ambient (exists `lib/lighting.glsl hemiLambert`):
`amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * n.y);`
An UP-biased normal for blades (`nAmb = normalize(n + vec3(0, k, 0))`) makes a blade read
the sky half; lower `k` = darker interior (R2 `ambientUpBias`).

Lit colour: `lit = albedo * (amb * ao + key * diffuse);` AO multiplies the AMBIENT, and the
key only partially (`GROUND_AO_ON_KEY` exists): a crevice darkens against the sky but keeps
its sunlit rim.

## §3 Ambient occlusion sources (no SSAO at walk)

- Scanned AO: `arm.r` (Poly Haven ARM = AO, roughness, metallic) or `srao.g` (our packed
  ground array). Apply as §2.
- Sward AO: `ao = mix(uRootAo, 1.0, up)` along the blade, times `mix(1, uDensDark, dens)` for
  the sward density (exists). The reference's dark interior is this term plus shadows.
- Canopy AO on the ground: `uField.g` (baked canopy) darkens the floor under crowns (exists:
  `groundUnderGrass`, `groundMark`). With cascade shadows on, scale it down (R1 CP1.7).
- Crown interior: `ao = mix(0.6, 1.0, depthFromCentre)` (exists in `tree.frag`).
- Contact AO for decals/stones: `1 - k * exp(-heightAboveGround / r)` (cheap, R3/R5).

## §4 Shadows (R1)

Cascade pick by view depth `z` (positive): `i = z < s0 ? 0 : (z < s1 ? 1 : 2)`.

Light-space position: `p = (BIAS * P_i * V_i) * vec4(world + n * nb, 1)`, `p /= p.w`, with
`BIAS` mapping clip [-1,1] -> [0,1] and the normal-offset `nb = normalBiasTexels * texelM_i *
(1.2 - ndl)` (more offset at grazing angles, where acne appears).

Depth test with hardware PCF (`sampler2DShadow`, `compareFunction = LessEqualCompare`,
linear filter): `lit = texture(uShadow_i, vec3(p.xy, p.z - depthBias))` returns 0..1
(2x2 bilinear compare). Five taps: centre + (±t, ±t) in texture units, averaged.

Cascade blend: `t = smoothstep(edge_i - band, edge_i, z); s = mix(s_i, s_{i+1}, t)`. Far fade:
`s = mix(s, 1, smoothstep(farFadeStart, s2, z))`. Low sun: `strength *= smoothstep(0,
sunMinY, uSunDir.y)`.

Stable cascades (no swim): fit a SPHERE to the frustum slice and snap its centre to the
light-space texel grid (R1 CP1.1 gives the formulas). The ortho size never changes with the
camera's rotation, so texels do not re-sample a still edge.

Receive cost control: grass and forbs sample the shadow ONCE per plant at the root in the
VERTEX shader (every vertex of a blade evaluates the same root point, the result rides an
existing varying); surfaces with real normals (terrain, rocks, bark, cards) sample per pixel.

Far shadow from the terrain: a baked horizon map (R1 CP1.8): per 16 m texel and 8 azimuths
the maximum `tan(elevation)` of the skyline; `lit = smoothstep(tanH - soft, tanH + soft,
tan(sunElevation))` interpolating the two nearest azimuths.

## §5 Translucency (thin leaves, petals, blades, plumes)

Transmission of the key through a thin sheet (view independent, exists for trees):
`T = albedo * key * transmit * max(dot(-n, l), 0.0);` `transmit` 0.3-0.5 for leaves, 0.45
petals, 0.6 grass plumes.

The view-dependent lobe (exists `grass/bladeBacklight.glsl`): bright when looking toward the
sun through the sheet: `thin = pow(1 - abs(dot(nGeom, v)), 2); lobe = key * albedo * gain *
thin * pow(max(dot(v, -l), 0), e) * mix(1, up, tipShare);` `e` 2-4.

Both are KEY light: multiply by the shadow factor, or a shadowed leaf glows.

Subsurface colour shift (optional, cheap): transmitted light is greener/yellower than the
reflected: multiply `T` by `vec3(0.9, 1.05, 0.6)` (config), which is what makes backlit
leaves look like leaves and not like lit paper.

## §6 Specular

Blinn-Phong with a roughness map (exists `lib/lighting.glsl sunSpec`):
`h = normalize(l + v); ndh = max(dot(n, h), 0); spec = key * pow(ndh, mix(120, 2, rough)) * F * ndl * ndv;`
with `F = (0.04 + 0.36 * wet) * (1 - 0.5 * rough)`.

GGX (use only where a brief says so; costs more): `a = rough^2; d = ndh*ndh*(a*a - 1) + 1;
D = a*a / (3.14159 * d*d);` `F = F0 + (1 - F0) * pow(1 - vdh, 5)` with `F0 = 0.04`; `G`
Smith-Schlick with `k = (rough+1)^2/8`; `spec = key * D * F * G / (4 * ndl * ndv + 1e-4) * ndl`.

Sheen on blades and petals: a narrow lobe masked by `up`: `sheen = key * gain * pow(ndh,
exp) * up;` (`exp` 24, `gain` 0.08-0.25). Buttercup petals: a real mirror-like gloss, GGX
with `rough` 0.25.

Sky specular for wet surfaces (exists `skySpec`): Schlick toward grazing with `F0 0.02`.

## §7 Normal mapping without tangents (exists `scatter.frag.glsl`)

```glsl
vec3 nGeo = normalize(vNormal);
vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
vec2 dux = dFdx(vUv),  duy = dFdy(vUv);
vec3 T = normalize(dpx * duy.y - dpy * dux.y);
vec3 B = normalize(-dpx * duy.x + dpy * dux.x);
vec3 nm = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;   // OpenGL convention (green up): Poly Haven *_nor_gl
vec3 n = normalize(T * nm.x + B * nm.y + nGeo * nm.z);
```
Scale the bump: `nm.xy *= bumpK` before normalizing (config, 0.5-1.5).

## §8 Bump from a height channel (when a layer has height but no normal, or for the trail lip)

Finite differences on a height field `h(uv)` with texel `e` and strength `s`:
```glsl
float hx = h(uv + vec2(e, 0)) - h(uv - vec2(e, 0));
float hz = h(uv + vec2(0, e)) - h(uv - vec2(0, e));
vec3 nT = normalize(vec3(-hx * s, 2.0 * e, -hz * s));   // tangent space, y up
```
For an ANALYTIC bump (the trail lip and ruts, R3 CP3.9): with `d` = distance from the axis,
`b(d)` the profile (a bump of height `A` and half-width `w`: `A * exp(-(d/w)^2)`), the
tangent-space normal is `normalize(vec3(-db/dd * dirX, 1, -db/dd * dirZ))` where `(dirX,
dirZ)` is the unit vector from the axis to the point; `db/dd = -2 d A exp(-(d/w)^2) / w^2`.

Blending two normals (detail over base), UDN (cheap): `n = normalize(vec3(n1.xy + n2.xy, n1.z));`
Whiteout (better): `n = normalize(vec3(n1.xy * n2.z + n2.xy * n1.z, n1.z * n2.z));`

## §9 Parallax (macro only, R3 CP3.8)

Steep parallax with a linear search, `steps` 8, height `h(uv)` in 0..1 (1 = high), the
view vector in tangent space `vT` (for the ground: `vT = vec3(v.x, v.z, v.y)` since the
ground's tangent frame is world X, world Z, up):
```glsl
vec2 parallaxUv(vec2 uv, vec3 vT, float scale, int steps) {
  float layer = 1.0 / float(steps);
  vec2 dUv = (vT.xy / max(vT.z, 0.25)) * scale * layer;   // clamp grazing views: no smearing
  float cur = 0.0; float hAt = 1.0 - h(uv);
  for (int i = 0; i < 16; i++) { if (i >= steps || cur >= hAt) break; uv -= dUv; hAt = 1.0 - h(uv); cur += layer; }
  return uv;
}
```
Gate it by `uRealMacro` and by distance (`d < 3 m`); `scale` 0.02 m.

## §10 Splat blending (exists: `lib/splat.glsl`, `ground/groundBlend.glsl`)

Height-aware weights so pebbles poke through soil instead of a cross-fade:
`hw_i = w_i + h_i; m = max_i(hw_i); w_i' = max(hw_i - (m - depth), 0); w_i' /= sum(w_i')`
(`heightCut` is the config). Triplanar for steep ground: `wt = pow(abs(n), k); wt /= dot(wt,
vec3(1))`. Anti-repeat: hex tiling with per-cell rotation (exists, `lib/hextile.glsl`).

## §11 Dither dissolve and LOD hand-over (exists `lib/dither.glsl`)

`dissolve(keep)`: discard where `bayer4(gl_FragCoord.xy) > keep`. A hand-over of two forms
over a band `[a, b]` uses complementary keeps with the SAME per-instance hash so each
instance is drawn by exactly one form at any distance:
`keepNear = 1 - smoothstep(a, b, d); keepFar = smoothstep(a, b, d);` and the hash offsets
the threshold per instance (`keep += (hash - 0.5) * 0.3`) so the band does not read as a
ring. Cards/impostors that stand in for geometry must have the same MEAN colour as the
geometry (measure, SHADING §14), or the band shows.

## §12 Aerial perspective (exists `lib/atmosFog.glsl`)

Transmittance `T = exp(-(d * rho)^2)` (exp2 fog) with the height term `rho *= exp(-(h -
baseY) / scaleM)`; `col = col * T + skyAlongRay * (1 - T)`. R9 adds the desaturation of the
transmitted light before the mix: `col = mix(col, vec3(luma(col)), (1 - T) * desatK)` (far
greens go grey-green before they go sky-blue, which is what the reference's 0.26 shows).

## §13 Tone map, bloom, grade (R1 CP1.10-1.12)

ACES filmic, three's fit (copy this exactly; it is what live uses, so the post pass keeps
continuity; MIT, credit in THIRD_PARTY_NOTICES.md):
```glsl
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 acesFilmic(vec3 c, float exposure) {
  const mat3 IN = mat3(0.59719, 0.07600, 0.02840,  0.35458, 0.90834, 0.13383,  0.04823, 0.01566, 0.83777);
  const mat3 OUT = mat3(1.60475, -0.10208, -0.00327,  -0.53108, 1.10813, -0.07276,  -0.07367, -0.00605, 1.07602);
  c *= exposure / 0.6;
  c = IN * c; c = RRTAndODTFit(c); c = OUT * c;
  return clamp(c, 0.0, 1.0);
}
```
(GLSL `mat3(...)` is column-major: the three columns above are three's columns.)

sRGB encode: `c <= 0.0031308 ? 12.92 c : 1.055 pow(c, 1/2.4) - 0.055` per channel
(three's `<colorspace_fragment>` does it when the target is the canvas).

Bloom threshold with a soft knee (`t` threshold, `k` knee):
```glsl
float br = max(c.r, max(c.g, c.b));
float soft = clamp(br - t + k, 0.0, 2.0 * k); soft = soft * soft / (4.0 * k + 1e-5);
float w = max(soft, br - t) / max(br, 1e-5);
return c * w;
```
Downsample: 4 bilinear taps at (±0.5, ±0.5) texels of the SOURCE, averaged (a box filter
on a half-res target). Upsample: 9-tap tent `[1 2 1; 2 4 2; 1 2 1] / 16` at 1 texel of the
destination, added to the finer level. Composite: `scene + bloom * strength`.

Grade (analytic, cheap):
```glsl
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 hueShift(vec3 c, float a) {                                   // rotation about the grey axis
  const vec3 k = vec3(0.57735); float cs = cos(a), sn = sin(a);
  return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}
vec3 grade(vec3 c, float contrast, float sat, vec3 shadowTint, float hlDesat, float greenDeg) {
  float l = luma(c);
  c = mix(vec3(l), c, sat);
  c = 0.18 * pow(max(c, 0.0) / 0.18, vec3(contrast));
  c *= mix(shadowTint, vec3(1.0), smoothstep(0.0, 0.25, l));
  c = mix(c, vec3(luma(c)), smoothstep(0.6, 1.5, l) * hlDesat);
  float g = clamp((c.g - max(c.r, c.b)) / max(c.g, 1e-3), 0.0, 1.0);
  return mix(c, hueShift(c, radians(greenDeg)), g);
}
```

## §14 Measuring a colour match (the gates use these)

On an sRGB plate crop: mean RGB; luminance `0.2126 R + 0.7152 G + 0.0722 B` percentiles p2,
p50, p98; saturation `(max - min) / max` averaged; `G/R` of the means. Two forms "match"
when means are within 6 of 255 (hand-overs) or 12 (reference colours), and p2/p50/p98 are
inside the brief's bands. `tools/plate_stats.py` (RL0.3) prints exactly these.

## §15 Depth of field (R9) and sharpen

Circle of confusion in pixels: `coc = clamp(apertureK * abs(d - f) / d * H, 0, maxCoc)`
with `H` the viewport height in px; blur the half-res scene with a disc of radius `coc`
(2 passes, 8 taps each), composite by `coc / maxCoc`. Far only (`d > f`), macro only.
Sharpen (CAS-like): `c' = c + k * (c - blur3x3(c))`, `k` 0.2-0.3, macro only.

## §16 Lighting a baked card or impostor (R2 cards, R6 trees)

The bake stores a tangent-space normal (`rgb = n * 0.5 + 0.5`) and depth. At draw: `n =
normalize(mat3(cardRight, cardUp, cardNormal) * (tex * 2 - 1))`; then §2 diffuse with the
wrap, §3 AO from the baked depth (`ao = mix(aoFloor, 1, depth)`), §5 transmission. An
impostor lit this way has the mesh's brightness under any sun, which is the condition for a
pop-free hand-over.

## §17 Wind (exists `lib/wind.glsl windAt`)

One field for everything: grass, cards, plumes, trees. A new card type applies
`windAt(xz, uWindDir, uWindSpeed, uGust, uTime)` with its own stiffness scale from config;
never a private sine.

## §18 What makes "cartoon", in one list (check every pair against it)

Flat even light (no cast shadows, bright ambient) - saturated uniform green - every blade
the same shape and lean - sprite trees with round crowns - hard LOD steps - clean ground
with no litter - objects placed independently - no haze gradient - clipped white sky - one
bright brown path stroke. Each item has an owner above; a pair that still shows one of them
is not accepted.
