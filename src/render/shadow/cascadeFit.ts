/* cascadeFit.ts - where a shadow cascade's orthographic camera sits (SHADING.md §4).
 * Purpose: a cascade covers one slice [near, far] of the view frustum. The cover is the
 * slice's bounding SPHERE, not its box: a sphere's size does not change when the camera
 * turns, and its centre is snapped to the light-space texel grid, so a still scene has
 * still shadow edges (no swim). Pure: no renderer, no three Camera - Vector3/Matrix4 only,
 * so it runs in Node (the same trick render/light.test.ts uses).
 * Inputs: the view camera's vertical fov (deg), aspect, position, forward; the slice; the
 * sun direction (unit, TOWARD the sun); the map size in texels.
 * Outputs: centre (snapped), radius, texel size in metres, the light basis.
 * Invariants: the sphere contains all 8 slice corners (cascadeFit.test.ts pins it, so a
 * cascade can never clip a corner it was given); the radius does not depend on where the
 * camera LOOKS (rotation invariance - that is the whole reason for using a sphere); the
 * snap never moves the centre along the sun, because depth along the light is not a
 * resolution problem and moving it would slide the whole depth range between frames.
 * How to change safely: nothing here reads config or a global - the caller (the shadow
 * system, CP1.2) owns the slice distances, the map size and the sun, and passes them in.
 * Keep it that way: the moment this module reaches for REAL_V1 it stops being testable and
 * the swim bug comes back invisible. */
import * as THREE from 'three';

/** |sun.y| above which the world +Y axis is too parallel to the sun to build a basis from;
 * the basis then uses +Z as its up reference instead. Not a look knob - a degeneracy guard
 * (0.99 of a unit vector is about 8 deg from overhead), so it lives here, not in config. */
const SUN_OVERHEAD_Y = 0.99;

export interface SliceSphere {
  /** Distance from the eye to the sphere centre, along the view forward. Metres. */
  zc: number;
  /** Sphere radius. Metres. */
  r: number;
}

export interface LightBasis {
  right: THREE.Vector3;
  up: THREE.Vector3;
}

export interface CascadePlacement {
  center: THREE.Vector3;
  radius: number;
  /** One texel of the shadow map, in world metres: 2 * radius / sizePx. */
  texelM: number;
  basis: LightBasis;
}

/** Centre distance and radius of the sphere through the 8 corners of the slice.
 * Derivation: the near and far rectangles have circumradii rn and rf (their half-diagonals);
 * the sphere through both rings has its centre on the axis at the point where the two
 * sqrt(rf^2 - (far - z)^2) and sqrt(rn^2 - (z - near)^2) half-chords meet, which reduces to
 * the closed form below. It is then clamped into [near, far] so a slice whose far rectangle
 * dwarfs the near one keeps its centre inside the slice instead of falling behind the eye. */
export function sliceSphere(fovDeg: number, aspect: number, near: number, far: number): SliceSphere {
  const t = Math.tan(THREE.MathUtils.degToRad(fovDeg) * 0.5);
  const hn = near * t;
  const hf = far * t;
  const wn = hn * aspect;
  const wf = hf * aspect;
  const rn2 = wn * wn + hn * hn;
  const rf2 = wf * wf + hf * hf;
  let zc = 0.5 * (near + far) + (0.5 * (rf2 - rn2)) / (far - near);
  zc = Math.min(far, Math.max(near, zc));
  const r = Math.sqrt((far - zc) * (far - zc) + rf2);
  return { zc, r };
}

/** A right-handed basis perpendicular to the sun (up flips to +Z when the sun is overhead).
 * right x up == the sun direction, so a light-space matrix built from it looks down the sun. */
export function lightBasis(sun: THREE.Vector3, out: LightBasis): LightBasis {
  const worldUp = Math.abs(sun.y) > SUN_OVERHEAD_Y ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  out.right.crossVectors(worldUp, sun).normalize();
  out.up.crossVectors(sun, out.right).normalize();
  return out;
}

/** Snap a point to the light-space texel grid (keeps its component along the sun). */
export function snapToTexel(
  p: THREE.Vector3,
  sun: THREE.Vector3,
  basis: LightBasis,
  texelM: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const x = Math.round(p.dot(basis.right) / texelM) * texelM;
  const y = Math.round(p.dot(basis.up) / texelM) * texelM;
  const z = p.dot(sun);
  return out.set(0, 0, 0).addScaledVector(basis.right, x).addScaledVector(basis.up, y).addScaledVector(sun, z);
}

/** The whole placement for one cascade. `forward` is the view camera's unit forward. */
export function placeCascade(
  fovDeg: number,
  aspect: number,
  camPos: THREE.Vector3,
  forward: THREE.Vector3,
  near: number,
  far: number,
  sun: THREE.Vector3,
  sizePx: number,
  out: CascadePlacement
): CascadePlacement {
  const s = sliceSphere(fovDeg, aspect, near, far);
  out.radius = s.r;
  out.texelM = (2 * s.r) / sizePx;
  lightBasis(sun, out.basis);
  const raw = out.center.copy(camPos).addScaledVector(forward, s.zc);
  snapToTexel(raw, sun, out.basis, out.texelM, out.center);
  return out;
}

/** Clip [-1,1] -> texture [0,1]: multiply a shadow-map lookup by this after the light
 * view-projection (the classic depth-bias matrix; CP1.2 bakes it into the shadow matrix). */
export const SHADOW_BIAS = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, 0.5, 0, 0.5,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1
);

/** WebGPU's clip Z is already [0,1], so it must not be remapped again (that compresses
 * every stored depth into [0.5,1]). Its depth textures also use the top-left V origin,
 * so the light-space Y has to be flipped: three does this in the receiver with
 * `shadowCoord.y.oneMinus()` (ShadowNode.js), but lib/shadow.glsl samples p.xy directly,
 * so the flip is baked into this matrix instead. Omitting it mirrors every footprint about
 * the cascade centre line, which moves as the cascade refits on a pan = swimming shadows. */
export const SHADOW_BIAS_WEBGPU = new THREE.Matrix4().set(
  0.5, 0, 0, 0.5,
  0, -0.5, 0, 0.5,
  0, 0, 1, 0,
  0, 0, 0, 1
);

/** The bias matrix matching the coordinate system the camera will actually render with. */
export function shadowBiasFor(cam: THREE.Camera): THREE.Matrix4 {
  return cam.coordinateSystem === THREE.WebGPUCoordinateSystem
    ? SHADOW_BIAS_WEBGPU : SHADOW_BIAS;
}

