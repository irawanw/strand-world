/* impostorRung.ts — R4 debug ladder (planner redirect 15:10). Faithful port of SmartImposter PR1:
 *  2 nearest hemi-oct frame on a camera-facing quad, NO march
 *  3 three frames + sharpened-barycentric blend, still no march
 *  4 ray-box + depth march (front crossings, shell 0.12 R, binary refine, ONE coverage decision
 *    per crossing) + gl_FragDepth
 *  5 live relight (shared lighting chunk) — after rung 4 passes
 * Inputs: albedo/normal atlases, radius, grid, centre, camera. Outputs: one mesh + camera update.
 * Invariants: frame helpers byte-identical to shared.glsl; no lighting baked into the atlas.
 * How to change safely: keep the frame UV/depth convention in lockstep with bakePackAtlas. */
import * as THREE from 'three';
import lightingSrc from '../../shaders/lib/lighting.glsl?raw';
import { resolveGlsl } from '../../render/shared/glslIncludes';
import { U } from '../../render/shared/uniforms';

const LIGHT_GLSL = /* glsl */ `
float signNZ5(float v){ return v >= 0.0 ? 1.0 : -1.0; }
vec3 octDecode2(vec2 e){
  vec3 v = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (v.y < 0.0) {
    vec2 p = (1.0 - abs(v.zx)) * vec2(signNZ5(v.x), signNZ5(v.z));
    v.x = p.x; v.z = p.y;
  }
  return normalize(v);
}
${resolveGlsl(lightingSrc)}
`;

import frameSrc from '../../shaders/lib/hemiOctFrame.glsl?raw';
const FRAME_GLSL = frameSrc;

const VERT = /* glsl */ `
precision highp float;
uniform vec3 uCentre; uniform vec3 uCamRight; uniform vec3 uCamUp; uniform float uRadius;
uniform int uRung;
out vec2 vQuad; out vec3 vLocal;
void main(){
  if (uRung >= 4) {
    // unit box -> world box of half-size uRadius around the atlas centre
    vec3 off = position * 2.0 * uRadius;
    vLocal = off;
    vQuad = position.xy * 2.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(uCentre + off, 1.0);
  } else {
    vec3 p = uCentre + uCamRight * position.x * 2.0 * uRadius + uCamUp * position.y * 2.0 * uRadius;
    vQuad = vec2(position.x, position.y) * 2.0;
    vLocal = p - uCentre;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
}`;

const FRAG = /* glsl */ `
precision highp float;
in vec2 vQuad; in vec3 vLocal;
uniform sampler2D uAlbedo; uniform sampler2D uNormal;
uniform float uGrid; uniform float uRadius; uniform vec3 uCamLocal;
uniform vec3 uCentre; uniform vec3 uCamRight; uniform vec3 uCamUp;
uniform vec3 uKeyDir; uniform vec3 uKeyColor; uniform vec3 uSkyColor; uniform vec3 uGroundColor;
uniform mat4 uViewProj; // projectionMatrix*viewMatrix (three.js does NOT expose these in fragment shaders)
uniform float uGain; // lab-only: compensates the atlas leaf albedo lacking the live leaf translucency term
uniform vec2 uForceCell; // lab-only: override the picked hemi-oct cell (debug 7)
uniform int uRung; uniform int uDebug;
out vec4 outColor;
${FRAME_GLSL}
${LIGHT_GLSL}

const float SHELL = 0.12;

float coverageAt(vec2 cell, vec2 uv){
  if (!inFrame(uv)) return 0.0;
  return texture(uNormal, atlasUV(cell, uv)).a;
}
// solid() from impostor.rint: depthAtlas(rg) -> (depth*2-1, coverage); front shell only.
bool solid(vec2 cell, vec3 s, float thick){
  if (!inFrame(s.xy)) return false;
  vec4 nd = texture(uNormal, atlasUV(cell, s.xy));
  // bakePackAtlas stores depth = 1.05 - t/R = frameZ directly in [0,1] (NOT remapped to [-1,1])
  float dz = nd.b;
  return nd.a > 0.02 && s.z <= dz && (thick <= 0.0 || s.z >= dz - thick);
}

// marchFrame() from impostor.rint: front-only crossings, binary refine, ONE coverage decision.
bool marchFrame(vec2 cell, vec3 o, vec3 d, float t0, float t1, out float tHit, out vec2 uvHit){
  vec3 f = frameDir(cell, uGrid);
  vec3 r, u; frameBasis(f, r, u);
  float s = 0.5 / uRadius;
  vec3 q0 = o - uCentre;
  vec3 A = vec3(dot(q0, r) * s + 0.5, dot(q0, u) * s + 0.5, dot(q0, f) / uRadius);
  vec3 B = vec3(dot(d, r) * s, dot(d, u) * s, dot(d, f) / uRadius);
  float thick = SHELL;
  // A ~14 m box at 21 steps is ~0.67 m/step and skips the 0.6 m trunk. Step in WORLD units
  // at <=0.2 m so a thin trunk always gets a sample inside its 0.12 R shell.
  int steps = clamp(int(ceil((t1 - t0) / 0.2)), 32, 192);
  float dt = (t1 - t0) / float(steps);
  float tPrev = t0;
  bool inside = false;
  for (int i = 0; i <= steps; i++) {
    float t = t0 + dt * float(i);
    vec3 S = A + B * t;
    bool so = solid(cell, S, thick);
    if (i == 0 || inside) { inside = so; tPrev = t; continue; }
    if (so) {
      float lo = tPrev, hi = t;
      for (int k = 0; k < 6; k++) {
        float mid = 0.5 * (lo + hi);
        if (solid(cell, A + B * mid, thick)) hi = mid; else lo = mid;
      }
      vec3 Sc = A + B * hi;
      if (coverageAt(cell, Sc.xy) > 0.5) { tHit = hi; uvHit = Sc.xy; return true; }
      inside = true;
    }
    tPrev = t;
  }
  return false;
}

void main(){
  gl_FragDepth = gl_FragCoord.z; // rung 2/3: keep the proxy depth; rung 4 overwrites it
  if (uDebug == 1) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; } // mesh rasterization test
  if (uDebug == 4) { outColor = vec4(normalize(uCamLocal) * 0.5 + 0.5, 1.0); return; } // camera-local vector
  if (uDebug == 5) { vec4 s = texture(uNormal, vec2(0.8125, 0.1875)); outColor = vec4(s.a, uGrid / 8.0, s.b, 1.0); return; } // raw atlas sample + grid
  vec3 viewDir = normalize(uCamLocal);
  vec2 gp = hemiOctEncode(viewDir) * (uGrid - 1.0); // VERTEX convention: picks the solid frame (probes 18:30)
  if (uDebug == 8) { outColor = vec4(gp / uGrid, 0.0, 1.0); return; } // GLSL-side gp probe
  vec2 base = min(floor(gp), vec2(uGrid - 2.0));
  vec2 fr = gp - base;
  vec2 cells[3]; vec3 w;
  if (fr.x + fr.y < 1.0) {
    cells[0] = base; cells[1] = base + vec2(1,0); cells[2] = base + vec2(0,1);
    w = vec3(1.0 - fr.x - fr.y, fr.x, fr.y);
  } else {
    cells[0] = base + vec2(1,1); cells[1] = base + vec2(1,0); cells[2] = base + vec2(0,1);
    w = vec3(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x);
  }
  w = w * w; w = w * w; w /= max(w.x + w.y + w.z, 1e-6);
  if (uForceCell.x >= 0.0) { cells[0] = uForceCell; w = vec3(1.0, 0.0, 0.0); } // single-cell probe
  if (uDebug == 2) { // atlas coverage of the 3 pick cells at uv 0.5 (R/G/B)
    float c0 = texture(uNormal, atlasUV(cells[0], vec2(0.5))).a;
    float c1 = texture(uNormal, atlasUV(cells[1], vec2(0.5))).a;
    float c2 = texture(uNormal, atlasUV(cells[2], vec2(0.5))).a;
    outColor = vec4(c0, c1, c2, 1.0); return;
  }

  vec3 linear; vec3 relightN = vec3(0.0, 1.0, 0.0);
  if (uRung <= 3) {
    // RUNG 2/3: billboard, NO march
    vec3 p = uCamRight * vQuad.x * uRadius + uCamUp * vQuad.y * uRadius;
    vec4 acc = vec4(0.0); float wsum = 0.0;
    for (int i = 0; i < 3; i++) {
      if (uRung == 2 && i > 0) break;
      vec3 f = frameDir(cells[i], uGrid);
      vec3 r, u; frameBasis(f, r, u);
      vec2 uv = vec2(dot(p, r) / (2.0*uRadius) + 0.5, dot(p, u) / (2.0*uRadius) + 0.5);
      if (!inFrame(uv)) continue;
      acc += texture(uAlbedo, atlasUV(cells[i], uv)) * (uRung == 2 ? 1.0 : w[i]);
      wsum += (uRung == 2 ? 1.0 : w[i]);
    }
    if (wsum < 1e-4) discard;
    linear = (acc / wsum).rgb;
  } else {
    // RUNG 4: box proxy -> ray/box -> depth march, deterministic heaviest frame
    vec3 camWorld = uCamLocal + uCentre;
    vec3 d = normalize(vLocal + uCentre - camWorld);
    vec3 lo = uCentre - vec3(uRadius), hi = uCentre + vec3(uRadius);
    vec3 inv = 1.0 / d;
    vec3 ta = (lo - camWorld) * inv, tb = (hi - camWorld) * inv;
    vec3 tmn = min(ta, tb), tmx = max(ta, tb);
    float t0 = max(max(max(tmn.x, tmn.y), tmn.z), 0.0);
    float t1 = min(min(tmx.x, tmx.y), tmx.z);
    if (t0 >= t1) discard;
    int pick = w.x > w.y ? (w.x > w.z ? 0 : 2) : (w.y > w.z ? 1 : 2);
    float th; vec2 uvh;
    bool hit = marchFrame(cells[pick], camWorld, d, t0, t1, th, uvh);
    if (uDebug == 3) { outColor = hit ? vec4(0.0,1.0,0.0,1.0) : vec4(1.0,0.0,0.0,1.0); return; }
    if (!hit) discard;
    vec4 a = texture(uAlbedo, atlasUV(cells[pick], uvh));
    linear = a.rgb;
    vec2 no = texture(uNormal, atlasUV(cells[pick], uvh)).rg * 2.0 - 1.0;
    relightN = octDecode2(no);
    // write the hit depth so the impostor intersects ground/mesh correctly
    vec3 hitWorld = camWorld + d * th;
    vec4 clip = uViewProj * vec4(hitWorld, 1.0);
    gl_FragDepth = (clip.z / clip.w) * 0.5 + 0.5;
  }
  linear = linear * linear; // undo sqrt(albedo) baked into map A
  if (uRung == 5) {
    // RUNG 5: live relight with the SHARED hemiLambert chunk and the game's own light uniforms.
    // relightN was decoded from the normal atlas at the actual march hit (cells[pick], uvh).
    linear = hemiLambert(relightN, linear, uKeyDir, uKeyColor, uSkyColor, uGroundColor) * uGain;
  }
  if (linear.r + linear.g + linear.b < 1e-4) discard;
  outColor = vec4(linear, 1.0);
  // Output transform without the chunks (they write gl_FragColor, which does not exist
  // in this GLSL3 shader). three injects the pars functions into every ShaderMaterial.
  #if defined( TONE_MAPPING )
    outColor.rgb = toneMapping( outColor.rgb );
  #endif
  outColor = linearToOutputTexel( outColor );
}`;


/** Mirror of the shader's hemi-oct pick, logged for the planner's pickFrame bisect. */
function logPick(view: THREE.Vector3, grid: number): void {
  const d = view.clone(); d.y = Math.max(d.y, 0);
  const s = Math.abs(d.x) + d.y + Math.abs(d.z) + 1e-8;
  const ex = (d.x + d.z) / s * 0.5 + 0.5, ey = (d.x - d.z) / s * 0.5 + 0.5;
  const gx = ex * grid - 0.5, gy = ey * grid - 0.5;
  const pickFor = (px: number, py: number): string => {
    const bx = Math.min(Math.floor(px), grid - 2), by = Math.min(Math.floor(py), grid - 2);
    const fx = px - bx, fy = py - by, lo = fx + fy < 1;
    const cells = lo ? [[bx, by], [bx + 1, by], [bx, by + 1]] : [[bx + 1, by + 1], [bx + 1, by], [bx, by + 1]];
    const w = lo ? [1 - fx - fy, fx, fy] : [fx + fy - 1, 1 - fy, 1 - fx];
    const w4 = w.map((v) => v * v * v * v), sum = w4[0]! + w4[1]! + w4[2]!;
    let bi = 0; for (let i = 1; i < 3; i++) if (w4[i]! > w4[bi]!) bi = i;
    return 'base=' + bx + ',' + by + ' cells=' + JSON.stringify(cells) +
      ' w=' + JSON.stringify(w4.map((v) => +(v / sum).toFixed(3))) + ' WIN=' + JSON.stringify(cells[bi]);
  };
  console.info('[conv] vertex gp=' + (ex * (grid - 1)).toFixed(3) + ',' + (ey * (grid - 1)).toFixed(3) + ' ' + pickFor(ex * (grid - 1), ey * (grid - 1)));
  console.info('[conv] centre gp=' + gx.toFixed(3) + ',' + gy.toFixed(3) + ' ' + pickFor(gx, gy));
  const bx = Math.min(Math.floor(gx), grid - 2), by = Math.min(Math.floor(gy), grid - 2);
  const fx = gx - bx, fy = gy - by;
  const lower = fx + fy < 1;
  const cells = lower ? [[bx, by], [bx + 1, by], [bx, by + 1]] : [[bx + 1, by + 1], [bx + 1, by], [bx, by + 1]];
  const w = lower ? [1 - fx - fy, fx, fy] : [fx + fy - 1, 1 - fy, 1 - fx];
  const w4 = w.map((v) => v * v * v * v); const sum = w4[0]! + w4[1]! + w4[2]!;
  const wn = w4.map((v) => +(v / sum).toFixed(3));
  console.info('[pick] dir=' + view.toArray().map((v) => v.toFixed(3)) +
    ' gp=' + gx.toFixed(3) + ',' + gy.toFixed(3) + ' base=' + bx + ',' + by +
    ' split=' + (lower ? 'lower' : 'upper') + ' cells=' + JSON.stringify(cells) + ' w=' + JSON.stringify(wn));
}

export interface RungImpostor {
  mesh: THREE.Mesh;
  setCamera(cam: THREE.Camera, centre: THREE.Vector3): void;
  dispose(): void;
}

export interface RungOpts {
  albedo: THREE.Texture; normal: THREE.Texture;
  centre: THREE.Vector3; radius: number; grid: number;
  rung: 2 | 3 | 4 | 5; debug?: number; gain?: number; forceCell?: [number, number] | undefined;
}

export function createRungImpostor(o: RungOpts): RungImpostor {
  if ((o.debug ?? 0) >= 6) logPick(new THREE.Vector3(), o.grid); // placeholder, real one in setCamera
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
    uniforms: {
      uAlbedo: { value: o.albedo }, uNormal: { value: o.normal },
      uCentre: { value: o.centre.clone() }, uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamLocal: { value: new THREE.Vector3() },
      uRadius: { value: o.radius }, uGrid: { value: o.grid }, uRung: { value: o.rung },
      uDebug: { value: o.debug ?? 0 }, uGain: { value: o.gain ?? 1 },
      uForceCell: { value: new THREE.Vector2(o.forceCell?.[0] ?? -1, o.forceCell?.[1] ?? -1) },
      uViewProj: { value: new THREE.Matrix4() },
      // live light uniforms BY REFERENCE — the game's time-of-day/weather updates U each frame
      uKeyDir: U.uKeyDir, uKeyColor: U.uKeyColor,
      uSkyColor: U.uSkyColor, uGroundColor: U.uGroundColor
    },
    transparent: true, side: THREE.DoubleSide, depthWrite: true
  });
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  const right = new THREE.Vector3(), up = new THREE.Vector3(), camPos = new THREE.Vector3();
  return {
    mesh,
    setCamera(cam: THREE.Camera, centre: THREE.Vector3): void {
      cam.updateMatrixWorld();
      right.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
      up.setFromMatrixColumn(cam.matrixWorld, 1).normalize();
      cam.getWorldPosition(camPos);
      (mat.uniforms.uViewProj!.value as THREE.Matrix4).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      (mat.uniforms.uCamRight!.value as THREE.Vector3).copy(right);
      (mat.uniforms.uCamUp!.value as THREE.Vector3).copy(up);
      (mat.uniforms.uCamLocal!.value as THREE.Vector3).copy(camPos).sub(centre);
      if ((o.debug ?? 0) >= 6) logPick(camPos.clone().sub(centre).normalize(), o.grid);
      (mat.uniforms.uCentre!.value as THREE.Vector3).copy(centre);
    },
    dispose(): void { geo.dispose(); mat.dispose(); }
  };
}
