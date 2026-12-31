/* headDiscCap.glsl - the near head's dome SURFACE: where a disc vertex sits on
 * the raised half dome, its normal, and the arc-length ratio the paint needs.
 * Chunk of forbHead.vert.glsl (include it after forb/headFrame.glsl and the
 * varyings, before the ray builder that reads none of it).
 * Inputs: aAzim/aT (the disc grid's own azimuth and height parameter), uDome
 *   (radiusFrac, liftFrac, florets, sides), uDomeSuperP, the HeadFrame.
 * Outputs: p/n in world space plus vUv (the disc's plane in disc-radius units),
 *   vArcK, and the frame varyings every layer writes.
 * Invariants:
 *   - the meridian is ONE smooth super-ellipse (r/R)^p + (z/H)^2 = 1: no plateau
 *     and no rim step, or the cap reads as a cheese wheel;
 *   - the normal is that curve's gradient, so the rim turns sideways and the pole
 *     catches the sky;
 *   - vArcK is 1.0 at the pole and grows toward the rim: the paint lattice is
 *     laid in ARC LENGTH so bullets stay round on the steep flank.
 * How to change safely: the arc integral and the plan radius must use the SAME
 *   p and lift as the position, or the lattice stretches again. */

/** The meridian's arc length from the POLE (t=1) down to t, in disc-radius
 * units, for (r/R)^p + (z/H)^2 = 1. Midpoint rule, 4 steps: the integrand is
 * smooth and the error is far under one floret. */
float domeArcUnit(float t, float pExp, float lift) {
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    float u = mix(t, 1.0, (float(i) + 0.5) * 0.25);
    // dr/dt = (2u/p)(1-u^2)^(1/p-1) in radius units; dz/dt = lift
    float d = (2.0 * u / pExp) * pow(max(1e-4, 1.0 - u * u), 1.0 / pExp - 1.0);
    s += sqrt(d * d + lift * lift);
  }
  return s * (1.0 - t) * 0.25;
}

/** The disc (aLayer 0): the raised half dome. Its meridian is
 * (r/R)^p + (z/H)^2 = 1 with p = uDomeSuperP - ONE smooth half-ellipsoid, no
 * plateau and no rim step (the review: "a cheese wheel: flat top with a side
 * band"). For that curve the outward normal is the gradient
 * (dir*(r/R)^(p-1)/R + faceN*2*(z/H)/H), so the rim turns sideways, the pole
 * catches the sky, and the top is the brightest part under a sun overhead. */
void discCap(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dir = hf.tA * cos(az) + hf.tB * sin(az);
  float pExp = max(uDomeSuperP, 2.0);
  float t = clamp(aT, 0.0, 1.0);
  float sup = pow(max(0.0, 1.0 - t * t), 1.0 / pExp);
  p = c + (dir * (uDome.x * sup) + hf.faceN * (uDome.y * t)) * r;
  n = normalize(dir * (pow(sup, pExp - 1.0) / max(uDome.x, 1e-3))
    + hf.faceN * (2.0 * t / max(uDome.y, 1e-3)));
  // the paint needs the disc's OWN plane in disc-radius units, not the grid:
  // a square lattice across it keeps the floret beads round at every radius,
  // which an (azimuth, ring) grid cannot do - it paints wedges.
  vUv = vec2(cos(az), sin(az)) * sup;
  // the arc ratio is taken just below the pole, where both lengths go to 0 but
  // their ratio goes to 1 (the flat top is not compressed)
  float ta = min(t, 0.985);
  vArcK = domeArcUnit(ta, pExp, max(uDome.y, 1e-4) / max(uDome.x, 1e-4))
    / max(pow(max(0.0, 1.0 - ta * ta), 1.0 / pExp), 1e-3);
  vShade = 1.0;
  vNotch = 0.0;
  vAzim = aAzim;
  vFaceN = hf.faceN;
  vAcross = hf.tA;
  vRadial = dir;
  vCast = vec2(0.0, 0.0);
}
