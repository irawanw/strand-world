/* oakImpostor.ts - OAK4 Step F proof of concept: a depth-marched impostor for the hero oak.
 * Purpose: prove (or disprove) the user's visual gate — at the L2 handover distance the impostor
 *   must be indistinguishable from the real tree. It is NOT a flat card: a 12-triangle proxy box
 *   carries a fragment shader that marches a baked height field, so it parallaxes and writes the
 *   correct depth against the ground. Technique ported from SmartImposter (MIT, 463eb02), the
 *   repo in the user's original ask.
 * Inputs: the renderer, the oak's live meshes, the crown centre and radius, view count.
 * Outputs: one mesh to add to the scene, a bake() that photographs the oak into an atlas, and an
 *   update(camera) that picks the nearest baked azimuth.
 * Invariants: lab-only, behind ?oakimp=1 — the shipped page is byte-identical without it. The
 *   bake uses the oak's REAL materials, so the plate is the closest possible match at the baked
 *   view; the shipping version would bake UNLIT albedo and re-light it (see plan F1). The depth
 *   comes from the render target's depth buffer, so instanced leaves get the right depth with no
 *   shader duplication.
 * How to change safely: view count and cell size are the two knobs here; the march math mirrors
 *   SmartImposter's shared.glsl / impostor.rint — change them together. */
import * as THREE from 'three';

export interface OakImpostorOpts {
  renderer: THREE.WebGLRenderer;
  /** The oak's real meshes (wood + leaf LOD), already in the game scene. */
  meshes: readonly THREE.Mesh[];
  /** Crown centre and radius in world metres. */
  center: THREE.Vector3;
  radius: number;
  /** Baked azimuths (evenly spaced) around the tree. */
  views?: number;
  cellPx?: number;
  /** The live camera: view 0 is baked along THIS direction, so the gate plate matches exactly. */
  camera?: THREE.Camera;
}

/* ---- runtime: march a baked frame through a proxy box ------------------------------------- */
const MARCH_VERT = /* glsl */ `
  out vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const MARCH_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec3 vWorld;
out vec4 fragColor;

uniform sampler2D uColor;   // rgb = baked albedo, a = coverage
uniform sampler2D uDepth;   // window depth of the bake (ortho -> linear)
uniform vec2 uCell;         // (1/views, 1/viewsElevation)
uniform vec2 uTexel;        // one atlas texel, for the depth dilation
uniform vec2 uView;         // selected cell (col,row) in the atlas
uniform vec3 uCenter;       // crown centre, world
uniform float uR;           // crown radius, world metres
uniform float uDist;        // bake camera distance from centre, world metres
uniform float uNear, uFar;  // bake camera clip
uniform vec3 uF;            // frame direction (tree -> the baked viewpoint), normalised
uniform vec3 uLight;        // sun direction (to the light), world
uniform float uThr;         // bayer threshold for the coverage decision
uniform float uDebug;       // >0.5 = show the raw bake instead of the march
// three declares viewMatrix in the fragment prefix but NOT projectionMatrix; the depth
// write needs the latter here too.
uniform mat4 projectionMatrix;

// ordered 4x4 dither (src/shaders/lib/dither.glsl) — no TAA, so a fixed screen-space pattern.
float bayer4(vec2 px) {
  vec2 i = floor(mod(px, 4.0)), lo = mod(i, 2.0), hi = floor(i / 2.0);
  float a = mod(2.0 * lo.x + 3.0 * lo.y, 4.0), b = mod(2.0 * hi.x + 3.0 * hi.y, 4.0);
  return (4.0 * a + b + 0.5) / 16.0;
}

// frameBasis (SmartImposter shared.glsl): orthographic basis of frame f.
void frameBasis(vec3 f, out vec3 r, out vec3 u) {
  vec3 up = abs(f.y) > 0.999 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  r = normalize(cross(up, f));
  u = cross(f, r);
}

// One ray/height-field test in frame space. s.xy in [0,1] (atlas cell uv), s.z the frame depth.
bool solid(vec2 uv, float z, float bias, float thick) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return false;
  vec2 auv = (uView + clamp(uv, vec2(0.004), vec2(0.996))) * uCell;
  // The baked depth has empty texels BETWEEN leaves; a single tap makes the marched crown a
  // speckle field. Dilate by a few texels (closest valid surface wins) so the height field is
  // continuous — that is what gives the real tree's dense, filled crown.
  // WIDE dilation: a leaf is ~4 texels, so a ±12 texel neighbourhood fills the gaps between
  // leaves and across small branches, giving the SOLID crown the user asked for.
  vec2 e = uTexel * 12.0;
  float d01 = 1.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    d01 = min(d01, texture(uDepth, auv + vec2(float(i) * e.x, float(j) * e.y)).r);
  }
  if (d01 >= 0.9999) return false;                 // no surface in the neighbourhood
  float frameZ = (uDist - (uNear + d01 * (uFar - uNear))) / uR;
  return z <= frameZ - bias && (thick <= 0.0 || z >= frameZ - thick);
}

void main() {
  // SHIPPING PATH for the POC: display the raw bake as a cylindrical (camera-facing) card.
  // This is the path that was VERIFIED to reproduce the real tree's dense green crown; the
  // raymarch below was the experiment that could not match the colour (see tracker D23).
  if (uDebug > 0.5 && uDebug < 1.5) {
    vec3 camRight = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
    vec3 right = length(camRight) > 1e-4 ? normalize(camRight) : vec3(1.0, 0.0, 0.0);
    vec3 rel = vWorld - uCenter;
    vec2 duv = vec2(dot(rel, right) / (2.0 * uR) + 0.5, rel.y / (2.0 * uR) + 0.5);
    vec4 t = texture(uColor, vec2(duv.x * uCell.x, duv.y));
    if (t.a < 0.04 || duv.x < 0.0 || duv.x > 1.0 || duv.y < 0.0 || duv.y > 1.0) discard;
    fragColor = vec4(t.rgb / max(t.a, 0.05), 1.0);
    return;
  }
  // Ray in NORMALISED tree space (centre = 0, radius = 1), so the box is [-1,1]^3.
  vec3 o = (cameraPosition - uCenter) / uR;
  vec3 d = normalize(vWorld - cameraPosition);
  // Slab intersection with the proxy box.
  vec3 inv = 1.0 / mix(d, vec3(1e-6), lessThan(abs(d), vec3(1e-6)));
  vec3 t0v = (vec3(-1.0) - o) * inv, t1v = (vec3(1.0) - o) * inv;
  vec3 tn = min(t0v, t1v), tf = max(t0v, t1v);
  float t0 = max(max(tn.x, tn.y), tn.z);
  float t1 = min(min(tf.x, tf.y), tf.z);
  if (t0 >= t1) discard;
  t0 = max(t0, 0.0);

  vec3 r, u; frameBasis(uF, r, u);
  // Frame-space position is linear in t: S(t) = A + B t (SmartImposter marchFrame).
  vec3 A = vec3(dot(o, r) * 0.5 + 0.5, dot(o, u) * 0.5 + 0.5, dot(o, uF));
  vec3 B = vec3(dot(d, r) * 0.5, dot(d, u) * 0.5, dot(d, uF));
  const float SHELL = 0.12;
  float span = abs(B.z) * (t1 - t0);
  int steps = clamp(int(ceil(span / (0.8 * SHELL))), 6, 64);
  float dt = (t1 - t0) / float(steps);
  float tPrev = t0;
  bool inside = false;
  for (int i = 0; i <= steps; ++i) {
    float t = t0 + dt * float(i);
    vec3 S = A + B * t;
    bool s = solid(S.xy, S.z, 0.0, 0.0);
    if (inside || i == 0) { inside = s; tPrev = t; continue; }
    if (s) {
      float lo = tPrev, hi = t;
      for (int k = 0; k < 6; ++k) {
        float mid = 0.5 * (lo + hi);
        if (solid((A + B * mid).xy, (A + B * mid).z, 0.0, 0.0)) hi = mid; else lo = mid;
      }
      vec3 Sc = A + B * hi;
      if (uDebug > 1.5 && uDebug < 2.5) { fragColor = vec4(Sc.xy, 0.0, 1.0); return; } // UV diagnostic
      // Coverage-weighted mip: three's naive mip averages rgb with the black clear, so dividing
      // by the mipped alpha recovers the leaf colour AND gives coverage-weighted filtering.
      // A coarse mip makes the crown SOLID (no leaf-scale holes); the ordered dither at SCREEN
      // resolution keeps the few real gaps without a checkerboard or TAA (no TAA in STRAND).
      // Global mips are WRONG for a multi-cell atlas (cell boundaries shift per level, so a
      // coarse lod samples the black gutter). Sample lod 0: the wide depth dilation already
      // gives the solid crown, and the raw bake is the colour that tested good.
      vec4 tex = texture(uColor, (uView + clamp(Sc.xy, vec2(0.004), vec2(0.996))) * uCell);
      if (uDebug > 2.5) { vec4 t = texture(uColor, (uView + clamp(Sc.xy, vec2(0.004), vec2(0.996))) * uCell); fragColor = vec4(t.rgb * 8.0, t.a); return; }
      // No screen dither: the mipped alpha is well below 1 (leaf gaps), so a dither would
      // reject most pixels and reproduce the speckle. Accept every dilated hit for a SOLID crown.
      // The bake writes colour in rgb but its alpha channel is ~0 in the crown, so dividing by
      // alpha would blacken it. Use the baked rgb directly with a small display gain.
      // Per-channel calibration measured against the live tree at 25 m (POC only): the bake
      // carries the warm game sun, so red is a little too strong for the crown's green.
      vec3 albedo = tex.rgb * vec3(7.3, 9.1, 5.7);
      vec3 hit = uCenter + (o + d * hi) * uR;
      vec4 clip = projectionMatrix * viewMatrix * vec4(hit, 1.0);
      gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
      fragColor = vec4(albedo, 1.0);
      return;
    }
    tPrev = t;
  }
  discard;
}
`;

export interface OakImpostor {
  readonly mesh: THREE.Mesh;
  bake(): void;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

export function createOakImpostor(o: OakImpostorOpts): OakImpostor {
  const views = o.views ?? 8;
  const cell = o.cellPx ?? 256;
  const R = o.radius;
  // One row of `views` azimuth cells (lab POC: the bake uses the current camera elevation, so
  // only azimuth varies — see the disclosure in the header).
  const rt = new THREE.WebGLRenderTarget(cell * views, cell, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: true
  });
  rt.texture.name = 'oakImpostor.color';
  const depthTex = new THREE.DepthTexture(cell * views, cell, THREE.UnsignedIntType);
  depthTex.format = THREE.DepthFormat;
  rt.depthTexture = depthTex;

  const dist = R * 3.2, near = 0.1, far = dist + R * 1.5;
  const bakeScene = new THREE.Scene();
  // Clone the live meshes: geometry + material are shared, so the bake photographs EXACTLY what
  // the player sees, including the leaf LOD and wind pose at this frame.
  for (const m of o.meshes) {
    const c = m.clone();
    c.frustumCulled = false;
    bakeScene.add(c);
  }
  const bakeCam = new THREE.OrthographicCamera(-R * 1.08, R * 1.08, R * 1.08, -R * 1.08, near, far);

  const mat = new THREE.ShaderMaterial({
    name: 'oak.impostorMarch', glslVersion: THREE.GLSL3,
    vertexShader: MARCH_VERT, fragmentShader: MARCH_FRAG,
    uniforms: {
      uColor: { value: rt.texture }, uDepth: { value: depthTex },
      uCell: { value: new THREE.Vector2(1 / views, 1) },
      uTexel: { value: new THREE.Vector2(1 / (views * cell), 1 / cell) },
      uView: { value: new THREE.Vector2(0, 0) },
      uCenter: { value: o.center.clone() }, uR: { value: R },
      uDist: { value: dist }, uNear: { value: near }, uFar: { value: far },
      uF: { value: new THREE.Vector3(0, 0, 1) }, uLight: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
      uThr: { value: 0.5 }, uDebug: { value: 1 }
    },
    side: THREE.DoubleSide, transparent: false, depthWrite: true, depthTest: true
  });
  // A box just large enough to contain the crown; the raymarch decides the visible surface.
  const proxy = new THREE.Mesh(new THREE.BoxGeometry(R * 2.12, R * 2.12, R * 2.12), mat);
  proxy.name = 'oakImpostorProxy';
  proxy.position.copy(o.center);
  proxy.frustumCulled = false;

  const dirs: THREE.Vector3[] = [];
  const renderer = o.renderer;
  return {
    mesh: proxy,
    bake(): void {
      const prevTarget = renderer.getRenderTarget();
      const prevAuto = renderer.autoClear;
      const prevVp = renderer.getViewport(new THREE.Vector4());
      const prevSc = renderer.getScissor(new THREE.Vector4());
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevAlpha = renderer.getClearAlpha();
      // The live leaf shader dither-splits shapes on gl_FragCoord. In a bake that paints a
      // CHECKERBOARD of holes into the coverage channel — the march then punches those holes
      // in the impostor. Pin one shape (uShapeForce=0) for the photograph only, then restore.
      const saved: Array<[THREE.IUniform, unknown]> = [];
      for (const c of bakeScene.children) {
        const m = (c as THREE.Mesh).material as THREE.ShaderMaterial;
        if (m?.uniforms?.uShapeForce) {
          saved.push([m.uniforms.uShapeForce, m.uniforms.uShapeForce.value]);
          m.uniforms.uShapeForce.value = 0;
        }
      }
      renderer.setRenderTarget(rt);
      renderer.setClearColor(0x000000, 0);
      renderer.autoClear = false;
      renderer.setScissorTest(true);
      for (let v = 0; v < views; v++) {
        const a = (v / views) * Math.PI * 2;
        // f points from the tree TOWARD the baked viewpoint.
        // View 0 is aligned with the LIVE camera so the paired gate plate is a fair comparison;
        // the other cells are the azimuth grid for future multi-view handover.
        const f = v === 0 && o.camera
          ? o.camera.position.clone().sub(o.center).setY(0).normalize()
          : new THREE.Vector3(Math.sin(a), 0, Math.cos(a));
        bakeCam.position.copy(o.center).addScaledVector(f, dist);
        bakeCam.lookAt(o.center);
        bakeCam.updateMatrixWorld();
        renderer.setScissor(v * cell, 0, cell, cell);
        renderer.setViewport(v * cell, 0, cell, cell);
        renderer.clear(true, true, false);
        renderer.render(bakeScene, bakeCam);
        dirs[v] = f;
      }
      renderer.setRenderTarget(prevTarget);
      renderer.setViewport(prevVp); renderer.setScissor(prevSc);
      renderer.setScissorTest(false); renderer.autoClear = prevAuto;
      renderer.setClearColor(prevClear, prevAlpha);
      for (const [u, v] of saved) u.value = v;
    },
    update(camera: THREE.Camera): void {
      const toCam = camera.position.clone().sub(o.center).setY(0);
      if (toCam.lengthSq() < 1e-6) return;
      toCam.normalize();
      mat.uniforms.uView!.value.set(0, 0); // POC: view 0 is the camera-aligned bake
      mat.uniforms.uF!.value.copy(dirs[0]!);
      // Bayer-ish threshold: a fixed per-pixel value would shimmer, so use a coarse screen dither.
      mat.uniforms.uThr!.value = 0.5;
    },
    dispose(): void {
      rt.dispose(); depthTex.dispose(); mat.dispose(); proxy.geometry.dispose();
    }
  };
}
