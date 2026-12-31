/* water/seaWaves.glsl - the sea's first stages: the wave state at this point,
 * the normal and view frame, the specular roughness, the light, and the crest
 * foam source. Every value the later stages share is written here once.
 * Reads the uniforms water.frag declares and the varyings from water.vert.glsl.
 * How to change safely: keep the arithmetic order inside each stage (the golden
 * gate compares pixels); new shared state goes through SeaState, not locals. */
#include "water/seaState.glsl"

/** Wind, shallow-water damping, the four FFT cascades, the surf trains and the
 * rain lattice -> `grad`, the summed surface slope. */
void seaWaves(inout SeaState st) {
  // The pixel footprint, taken HERE because seaWaves runs before main()'s per-pixel
  // `if (st.under)` branch: a derivative inside non-uniform control flow is undefined
  // in WGSL (three switches the derivative_uniformity diagnostic off, so it compiles
  // and returns garbage per 2x2 quad) - on WebGPU the glitter, which reads it, drew
  // as coarse white blocks. WebGL gets the same value as before.
  st.pxM = max(abs(fwidth(st.p.x)), abs(fwidth(st.p.y)));
  st.pxMin = max(min(length(dFdx(st.p)), length(dFdy(st.p))), 1e-4);
  // One wind: the local velocity at this point, from the shared heading, mean
  // speed and gust amplitude. windAt() advects the gust field downwind, so the
  // steepness moves with the weather; it samples uTime (real seconds). The
  // spectrum itself is a mean-wind state baked on the CPU, so this only
  // re-weights chop.
  vec2 windV = windAt(st.p, uWindDir, uWindSpeed, uGust, uTime);
  st.gust = clamp(length(windV) / max(uWindRefMps, 0.1), 0.35, 2.2);
  float chop = mix(1.0, st.gust, uGustSteep);
  // Shallow water: the swell hands over to the shore trains at about the depth
  // where cascadeDamp starts to bite, so the cascades fade out with it here as
  // well as in the vertex shader, and the surf zone's slope comes from the
  // breakers instead.
  st.sh = shoreSample(st.p);
  st.depthBelow = depthSample(st.p);
  st.damp = cascadeDamp(st.depthBelow);
  st.shore = shoreWaves(st.p, st.sh);
  st.s0 = cascadeSlope(uSlope0, st.p, uLength.x, 1.0, st.damp.x);
  st.s1 = cascadeSlope(uSlope1, st.p, uLength.y, 1.0, st.damp.y);
  st.s2 = cascadeSlope(uSlope2, st.p, uLength.w, chop, st.damp.z);
  st.s3 = cascadeSlope(uSlope3, st.p, uLength.w, chop, st.damp.z);
  st.grad = st.s0.xy + st.s1.xy + st.s2.xy + st.s3.xy + st.shore.slope;
  // Rain: rain stamps the sea with a lattice of expanding splash annuli. The
  // amplitude arrives pre-multiplied by the rain amount, so a dry frame pays
  // only the branch. The chunk widens each annulus to this fragment's world
  // footprint and fades the lattice out past its Nyquist limit - without it a
  // 2.5 m lattice shimmers at 200 m.
  if (uRainRingAmp > 1e-4) {
    st.grad += rainRippleGrad(
      st.p,
      uTime,
      uRainRings.x,
      uRainRings.y,
      uRainRings.z,
      uRainRings.w,
      uRainRingAmp,
      max(abs(fwidth(st.p.x)), abs(fwidth(st.p.y)))
    );
  }
}

/** The wave normal, the face the eye sees, and the view frame shared by every
 * shading term. */
void seaNormal(inout SeaState st) {
  st.n = normalize(vec3(-st.grad.x, 1.0, -st.grad.y));
  // A camera below the surface sees the underside; flip the normal once here so
  // every term below (roughness, foam, the Snell window) reads the face it is on.
  st.under = !gl_FrontFacing;
  if (st.under) st.n.y = -st.n.y;
  st.V = normalize(cameraPosition - vWorld);
  st.dist = length(cameraPosition - vWorld);
  // The surface tilt projected to screen space: the refraction and reflection
  // samples are pushed DOWN-SLOPE by this, which is why a wave crest bends the
  // image below it instead of smearing it uniformly.
  vec3 dv = mat3(viewMatrix) * vec3(st.n.x, 0.0, st.n.z);
  st.nS = dv.xy - vView.xy / vView.z * dv.z;
  st.NoV = max(dot(st.n, st.V), 1e-4);
  st.NoL = dot(st.n, uKeyDir);
  st.viewCos = max(dot(-st.V, uCamForward), 0.05);
}

/** Specular roughness: the unresolved Cox-Munk slope plus the cascades'
 * unresolved second moments plus the normal's change across the pixel. */
void seaRoughness(inout SeaState st) {
  // Mean square slope of the sea at this pixel. `carried` is the second moment
  // the four cascades delivered here (already mip-averaged); `variance` is the
  // part of it that is real slope rather than the mean tilt of the sampled
  // patch. Cox-Munk (1954, large-scale fit) says a sea with a 10 m wind of W m/s
  // has mss ~ 0.0029 + 0.0051 * W of slope in the bands a renderer can never
  // resolve; whatever the cascades did not bring is added back as UNRESOLVED
  // slope, so the glint widens both when the mips averaged the chop away (far
  // sea) and when the wind rose faster than the spectrum's finest cascade can
  // show. The unresolved term is wind-driven chop, which the shallows do not
  // have once the swell has broken (damp.z^2), while the resolved `variance`
  // stays - the breakers themselves are real slope, and they are in `grad`.
  float carried = st.s0.z + st.s0.w + st.s1.z + st.s1.w + st.s2.z + st.s2.w + st.s3.z + st.s3.w;
  st.variance = max(st.s0.z - st.s0.x * st.s0.x, 0.0) + max(st.s0.w - st.s0.y * st.s0.y, 0.0) +
    max(st.s1.z - st.s1.x * st.s1.x, 0.0) + max(st.s1.w - st.s1.y * st.s1.y, 0.0) +
    max(st.s2.z - st.s2.x * st.s2.x, 0.0) + max(st.s2.w - st.s2.y * st.s2.y, 0.0) +
    max(st.s3.z - st.s3.x * st.s3.x, 0.0) + max(st.s3.w - st.s3.y * st.s3.y, 0.0);
  float mss =
    max(uMssBase + uMssPerMps * uWindSpeed - carried, 0.0) * st.damp.z * st.damp.z + st.variance;
  // Geometric specular AA (Kaplanyan 2010, "Dirt/Liquid"): the normal's change
  // across the pixel IS variance the shader cannot see. On the damped far field
  // this is the only term left - the mesh there is metres per triangle and the
  // cascades have been mip-averaged away - and it is what keeps a distant flat
  // sea from mirroring the sun glow as one white sheet along every coastline.
  vec3 dndx = dFdx(st.n), dndy = dFdy(st.n);
  st.geoVar = min(0.25 * (dot(dndx, dndx) + dot(dndy, dndy)), 0.18);
  float alpha2 = max(uSurface.x * uSurface.x + max(mss, uMssFloor) + st.geoVar, 1e-6);
  st.rough = sqrt(alpha2);
}

/** Cloud shade and the two light colours every later term reads. */
void seaLight(inout SeaState st) {
  // The same soft cloud field the terrain, the rocks and the grass are lit by,
  // so a cloud shadow crossing the bay darkens the water and the beach together.
  // The sea has no shadow map of its own.
  st.shade = 1.0 - cloudShadowAt(vWorld.xz, uSunDir, uWindDir * uWindSpeed, uTime);
  st.sun = uKeyColor * st.shade;
  st.ambient = uSkyColor;
}

/** Crest foam from the displacement textures' Jacobian. */
void seaFoamSources(inout SeaState st) {
  // The displacement textures carry the temporally recovered Jacobian in .w
  // (1 = calm, < 1 where the field is folding): three cascades summed with the
  // same shallow-water weights the vertex used, minus the 2 that the three
  // mixtures of 1 contribute.
  st.j.x = texture2D(uDisp0, st.p / uLength.x).w;
  st.j.y = texture2D(uDisp1, st.p / uLength.y).w;
  st.j.z = texture2D(uDisp2, st.p / uLength.z).w;
  st.jac = mix(1.0, st.j.x, st.damp.x) + mix(1.0, st.j.y, st.damp.y) + mix(1.0, st.j.z, st.damp.z) - 2.0;
  st.foamCrest = clamp((uFoam.x - st.jac) * uFoam.y, 0.0, 1.0);
}
