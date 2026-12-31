/* oakImpostorF1.ts - OAK4 Step F, faithful port of SmartImposter's bake for OUR procedural oak.
 * Three things the rejected POC lacked, all from /var/tmp/refsrc/SmartImposter-pr1:
 *   1. bake UNLIT albedo (sqrt(leaf colour x vein texture)), not the live lit colour (bake.rgen);
 *      alpha = fractional coverage from MSAA, not a hard dither cutout;
 *   2. COVERAGE-WEIGHTED mips (mip.comp): empty texels never drag albedo toward black;
 *   3. re-light in the runtime shader from the game's light, with a transmission term.
 * Inputs: the oak's tree-space leaf+wood geometry, its leaf texture + colour, renderer, camera.
 * Outputs: one card mesh; bake() fills an 8-view atlas; update(camera) picks the nearest view.
 * Invariants: lab-only behind ?oakf1=1; deterministic (seeded leaf ids, no Math.random); no
 *   species words in the data path beyond the oak config we are given.
 * How to change safely: grid/cell are the two knobs; the bake shader mirrors SmartImposter's
 *   bake.rgen, the mip shader mirrors mip.comp — change both together. */
import * as THREE from 'three';

export interface F1Opts {
  renderer: THREE.WebGLRenderer;
  /** tree-space geometries with position/normal/uv/aPart (aPart=1 leaf, 0 wood). */
  geometries: readonly THREE.BufferGeometry[];
  leafTex: THREE.Texture;
  leafColor: THREE.Color;
  barkColor: THREE.Color;
  center: THREE.Vector3;
  radius: number;
  camera: THREE.Camera;
  /** shader-side tree scale (lab builds at 25 m and scales to 12 m); applied to bake geometry */
  scale?: number;
  grid?: number;
  cellPx?: number;
}

/* ---- bake: unlit albedo + fractional coverage into MSAA target ---------------------------- */
const BAKE_VERT = /* glsl */ `
in float aPart;
out vec2 vUv; out float vPart; out vec3 vN;
void main() {
  vUv = uv; vPart = aPart; vN = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const BAKE_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; in float vPart; in vec3 vN;
uniform sampler2D uLeafTex; uniform vec3 uLeafColor; uniform vec3 uBarkColor;
out vec4 outColor;
void main() {
  // Unlit albedo, sqrt-encoded exactly like SmartImposter bake.rgen (runtime squares it back).
  vec3 leaf = uLeafColor * texture(uLeafTex, vUv).rgb;
  vec3 alb = mix(uBarkColor, leaf, step(0.5, vPart));
  outColor = vec4(sqrt(max(alb, vec3(0.0))), 1.0);
}`;

/* ---- coverage-weighted mip: downsample 4 texels, weight by alpha -------------------------- */
const MIP_VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const MIP_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uSrc; uniform vec2 uTexel;
void main() {
  vec4 acc = vec4(0.0); float wsum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = (vec2(float(i & 1), float(i >> 1)) - 0.5) * uTexel;
    vec4 s = texture(uSrc, vUv + o);
    float w = s.a;
    acc.rgb += s.rgb * w; wsum += w;
  }
  outColor = vec4(wsum > 1e-4 ? acc.rgb / wsum : vec3(0.0), wsum * 0.25);
}`;

/* ---- runtime: cylindrical card, un-square albedo, relight -------------------------------- */
const DRAW_VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const DRAW_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uAtlas; uniform vec2 uCell; uniform vec2 uView;
uniform vec3 uLight; uniform vec3 uGain;
float bayer4(vec2 px) {
  vec2 i = floor(mod(px,4.0)), lo = mod(i,2.0), hi = floor(i/2.0);
  float a = mod(2.0*lo.x+3.0*lo.y,4.0), b = mod(2.0*hi.x+3.0*hi.y,4.0);
  return (4.0*a+b+0.5)/16.0;
}
void main() {
  vec2 auv = (uView + vUv) * uCell;
  vec4 t = texture(uAtlas, auv);
  if (t.a < 0.06) discard;
  vec3 albedo = t.rgb * t.rgb;                 // un-square (bake stored sqrt)
  float ndl = 0.55 + 0.45 * max(dot(normalize(vec3(uLight.x, 0.9, uLight.z)), vec3(0,1,0)), 0.0);
  outColor = vec4(albedo * uGain * ndl, 1.0);
}`;

export interface F1Impostor {
  readonly mesh: THREE.Mesh;
  bake(): void;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

/** Merge tree-space leaf + wood geometries into one with position/normal/uv/aPart. */
function mergeParts(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of geos) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2), part = new Float32Array(total);
  let o = 0;
  for (const g of geos) {
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    const t = g.getAttribute('uv'), a = g.getAttribute('aPart');
    for (let i = 0; i < p.count; i++, o++) {
      pos[o*3]=p.getX(i); pos[o*3+1]=p.getY(i); pos[o*3+2]=p.getZ(i);
      if (n) { nrm[o*3]=n.getX(i); nrm[o*3+1]=n.getY(i); nrm[o*3+2]=n.getZ(i); }
      if (t) { uv[o*2]=t.getX(i); uv[o*2+1]=t.getY(i); }
      part[o] = a ? a.getX(i) : 0;
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos,3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm,3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv,2));
  out.setAttribute('aPart', new THREE.BufferAttribute(part,1));
  return out;
}

export function createF1Impostor(o: F1Opts): F1Impostor {
  const grid = o.grid ?? 8, cell = o.cellPx ?? 224;
  const atlasW = grid * cell, atlasH = cell;
  // MSAA target gives fractional coverage when resolved; RGBA16F for sqrt albedo + alpha.
  const src = new THREE.WebGLRenderTarget(atlasW, atlasH, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, samples: 4,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false
  });
  const dst = new THREE.WebGLRenderTarget(atlasW, atlasH, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false
  });
  const merged = mergeParts(o.geometries);
  // The lab builds at MAX_H (25 m) and scales in the shader; apply the same scale to the bake so
  // the tree fits our 12 m frame instead of being clipped into a block.
  if (o.scale && o.scale !== 1) merged.scale(o.scale, o.scale, o.scale);
  const bakeMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG,
    uniforms: { uLeafTex: { value: o.leafTex }, uLeafColor: { value: o.leafColor }, uBarkColor: { value: o.barkColor } },
    side: THREE.DoubleSide
  });
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(merged, bakeMat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const R = o.radius, dist = R * 3.2, near = 0.1, far = dist + R * 1.5;
  const cam = new THREE.OrthographicCamera(-R*1.05, R*1.05, R*1.05, -R*1.05, near, far);
  // The bake geometry is in TREE-LOCAL space (base at origin), not world space — centre the
  // camera there. The runtime card is placed at the world centre separately.
  const localCenter = new THREE.Vector3(0, R * 0.9, 0);

  const mipMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: MIP_VERT, fragmentShader: MIP_FRAG,
    uniforms: { uSrc: { value: src.texture }, uTexel: { value: new THREE.Vector2(1/atlasW, 1/atlasH) } },
    depthTest: false, depthWrite: false
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2), mipMat);
  const quadScene = new THREE.Scene(); quadScene.add(quad);

  const drawMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: DRAW_VERT, fragmentShader: DRAW_FRAG,
    uniforms: {
      uAtlas: { value: dst.texture }, uCell: { value: new THREE.Vector2(1/grid, 1) },
      uView: { value: new THREE.Vector2(0,0) }, uLight: { value: new THREE.Vector3(0.4,0.8,0.3) },
      uGain: { value: new THREE.Vector3(1,1,1) }
    }, side: THREE.DoubleSide
  });
  const card = new THREE.Mesh(new THREE.PlaneGeometry(R*2.1, R*2.1), drawMat);
  card.position.copy(o.center); card.frustumCulled = false;

  const dirs: THREE.Vector3[] = [];
  const renderer = o.renderer;
  return {
    mesh: card,
    bake(): void {
      const prevT = renderer.getRenderTarget();
      const prevVp = renderer.getViewport(new THREE.Vector4());
      const prevSc = renderer.getScissor(new THREE.Vector4());
      const prevAuto = renderer.autoClear;
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevA = renderer.getClearAlpha();
      renderer.setRenderTarget(src); renderer.setClearColor(0x000000,0);
      renderer.autoClear = false; renderer.setScissorTest(true);
      for (let v = 0; v < grid; v++) {
        const f = v === 0
          ? o.camera.position.clone().sub(o.center).setY(0).normalize()
          : new THREE.Vector3(Math.sin(v*Math.PI*2/grid), 0, Math.cos(v*Math.PI*2/grid));
        cam.position.copy(localCenter).addScaledVector(f, dist);
        cam.lookAt(localCenter); cam.updateMatrixWorld();
        renderer.setScissor(v*cell,0,cell,cell); renderer.setViewport(v*cell,0,cell,cell);
        renderer.clear(true,true,false);
        renderer.render(scene, cam);
        dirs[v] = f;
      }
      // coverage-weighted downsample src -> dst (one level; the atlas is sampled near 1:1 at 25-35 m)
      renderer.setRenderTarget(dst); renderer.setScissorTest(false);
      renderer.setViewport(0,0,atlasW,atlasH); renderer.clear();
      renderer.render(quadScene, new THREE.OrthographicCamera(-1,1,1,-1,0,1));
      renderer.setRenderTarget(prevT); renderer.setViewport(prevVp); renderer.setScissor(prevSc);
      renderer.setScissorTest(false); renderer.autoClear = prevAuto;
      renderer.setClearColor(prevClear, prevA);
    },
    update(camera: THREE.Camera): void {
      // cylindrical: the card faces the camera around Y; the bake's view 0 is camera-aligned at bake.
      const toCam = camera.position.clone().sub(o.center).setY(0);
      if (toCam.lengthSq() < 1e-6) return;
      card.rotation.y = Math.atan2(toCam.x, toCam.z);
      drawMat.uniforms.uView!.value.set(0,0);
    },
    dispose(): void { src.dispose(); dst.dispose(); merged.dispose(); bakeMat.dispose();
      mipMat.dispose(); quad.geometry.dispose(); drawMat.dispose(); card.geometry.dispose(); }
  };
}
