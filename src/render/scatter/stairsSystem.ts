/* stairsSystem.ts - draws the staircase of a place, its viewing terrace and the railing along the crest it leads to.
 * Purpose: a way up the crater's wall that can be seen and climbed (world/stairs.ts holds its line).
 * Inputs: the ground height, the place's row. Outputs: two meshes of boxes, lit by the scene's sun and sky.
 *   The terrace has a mesh of its own: it dissolves past TERRACE_M, where the hill under it is drawn too coarsely to hold it.
 * Invariants: nothing is built where a place has no stairs; the mesh is laid again when the ground under it changes
 *   (a finer survey came in), so it never floats. Nothing pops: the stairs are always drawn, the terrace dithers.
 * How to change safely: sizes of steps in world/stairs.ts STAIRS, of the rails here. */
import * as THREE from 'three';
import { float, positionView, screenCoordinate, smoothstep } from 'three/tsl';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { TERRACE_M } from '../../lod/worldReach';
import { bayer4 } from '../shared/ditherTsl';
import { DECK, type Deck, type HeightAt, layDeck, layStairs, STAIRS, stairsRow, type StairLine, type StairsRow } from '../../world/stairs';
import type { System } from '../../app/systems';

const RAIL = { postM: 1, thickM: 0.06, everyM: 2.4, low: 0.5 } as const;
const CONCRETE = new THREE.Color(0.24, 0.235, 0.22), WOOD = new THREE.Color(0.15, 0.115, 0.08), PAINTED = new THREE.Color(0.52, 0.5, 0.44);

/** Boxes gathered into one geometry. */
class Boxes {
  private readonly pos: number[] = []; private readonly nor: number[] = []; private readonly col: number[] = []; private readonly idx: number[] = [];
  private readonly unit = new THREE.BoxGeometry(1, 1, 1);
  add(m: THREE.Matrix4, c: THREE.Color, shade = 1): void {
    const p = this.unit.attributes.position!, n = this.unit.attributes.normal!, base = this.pos.length / 3;
    const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      this.pos.push(...v.fromBufferAttribute(p, i).applyMatrix4(m).toArray());
      this.nor.push(...v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize().toArray());
      this.col.push(c.r * shade, c.g * shade, c.b * shade);
    }
    for (const i of this.unit.index!.array) this.idx.push(base + i);
  }
  get any(): boolean { return this.idx.length > 0; }
  /** A bar from a to b. */
  bar(a: THREE.Vector3, b: THREE.Vector3, wide: number, high: number, c: THREE.Color): void {
    const d = b.clone().sub(a), q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(b, a, new THREE.Vector3(0, 1, 0)));
    this.add(new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(wide, high, d.length())), c);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const [k, a] of [['position', this.pos], ['normal', this.nor], ['color', this.col]] as const)
      g.setAttribute(k, new THREE.Float32BufferAttribute(a, 3));
    g.setIndex(this.idx); g.computeBoundingSphere();
    return g;
  }
}

/** Posts and two rails along points that already lie on the ground or the steps. */
function railing(out: Boxes, p: readonly THREE.Vector3[]): void {
  const t = RAIL.thickM, up = (v: THREE.Vector3, h: number): THREE.Vector3 => v.clone().setY(v.y + h);
  p.forEach((a, i) => {
    out.add(new THREE.Matrix4().compose(up(a, RAIL.postM / 2 - 0.25), new THREE.Quaternion(), new THREE.Vector3(t * 1.4, RAIL.postM + 0.5, t * 1.4)), PAINTED);
    const b = p[i + 1];
    if (b) for (const h of [RAIL.postM, RAIL.low]) out.bar(up(a, h), up(b, h), t, t, PAINTED);
  });
}

/** The crest from the top of the stairs to one side: each step goes on along the highest ground across it. */
function crest(l: StairLine, side: number, reach: number, groundAt: HeightAt): THREE.Vector3[] {
  const n = l.y.length - 1, at = { x: l.x0 + l.dx * n, z: l.z0 + l.dz * n }, out: THREE.Vector3[] = [];
  let hx = -l.dz * side, hz = l.dx * side;
  at.x += hx * STAIRS.widthM * 0.6; at.z += hz * STAIRS.widthM * 0.6;
  for (let s = 0; s < reach; s += RAIL.everyM) {
    let best = { x: at.x, z: at.z, h: -Infinity };
    for (let k = -4; k <= 4; k++) { const x = at.x - hz * k * 0.4, z = at.z + hx * k * 0.4, h = groundAt(x, z); if (h > best.h) best = { x, z, h }; }
    const was = out[out.length - 1];
    if (was) { const d = Math.hypot(best.x - was.x, best.z - was.z) || 1; hx = (best.x - was.x) / d; hz = (best.z - was.z) / d; }
    out.push(new THREE.Vector3(best.x, best.h, best.z));
    at.x = best.x + hx * RAIL.everyM; at.z = best.z + hz * RAIL.everyM;
  }
  return out;
}

/** A wooden terrace: boards on posts. */
function terrace(out: Boxes, d: Deck): void {
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(d.fx, d.fz));
  const long = DECK.aheadM + DECK.behindM, slab = 0.12, post = 13;
  const mid = (DECK.aheadM - DECK.behindM) / 2;
  const board = 0.2, n = Math.round((DECK.halfWideM * 2) / board);
  for (let i = 0; i < n; i++) {
    const side = (i + 0.5) * board - DECK.halfWideM, tone = 0.72 + 0.4 * Math.abs(Math.sin(i * 12.9898) * 43758.5 % 1);
    out.add(new THREE.Matrix4().compose(new THREE.Vector3(d.x + d.fx * mid - d.fz * side, d.y - slab / 2, d.z + d.fz * mid + d.fx * side), turn,
      new THREE.Vector3(board - 0.015, slab, long)), WOOD, tone);
  }
  for (const s of [-1, 0, 1]) for (const t of [DECK.aheadM - 0.25, -0.4]) {
    const side = s * (DECK.halfWideM - 0.25), at = new THREE.Vector3(d.x + d.fx * t - d.fz * side, d.y - slab - post / 2, d.z + d.fz * t + d.fx * side);
    out.add(new THREE.Matrix4().compose(at, turn, new THREE.Vector3(0.2, post, 0.2)), WOOD, 0.7);
  }
}

function stairs(out: Boxes, r: StairsRow, l: StairLine, groundAt: HeightAt): void {
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(l.dx, l.dz));
  const n = l.y.length - 1, yAt = (t: number): number => { const i = Math.min(n - 1, Math.floor(t)); return l.y[i]! + (l.y[i + 1]! - l.y[i]!) * (t - i); };
  const spot = (t: number, s: number, y: number): THREE.Vector3 => new THREE.Vector3(l.x0 + l.dx * t - l.dz * s, y, l.z0 + l.dz * t + l.dx * s);
  for (let t = 0, k = 0; t < n; k++) {
    // as long as one rise takes; level ground gets slabs
    let e = t + 0.25;
    while (e < n && e - t < 1.2 && yAt(e) - yAt(t) < STAIRS.riseM) e += 0.05;
    const y = yAt(t), deep = 0.9;
    out.add(new THREE.Matrix4().compose(spot((t + e) / 2, 0, y - deep / 2), turn,
      new THREE.Vector3(STAIRS.widthM, deep, e - t + 0.03)), CONCRETE, 0.9 + 0.2 * ((k * 7) % 5) / 5);
    t = e;
  }
  for (const s of [-0.5, 0, 0.5]) {
    const p: THREE.Vector3[] = [];
    for (let t = 0; t <= n; t += RAIL.everyM) p.push(spot(t, s * (STAIRS.widthM - 0.15), yAt(Math.min(t, n - 0.01))));
    railing(out, p);
  }
  for (const s of [-1, 1]) railing(out, crest(l, s, r.railM, groundAt));
}

export function createStairsSystem(scene: THREE.Scene, feet: { bareAt: HeightAt }): System {
  const groundAt: HeightAt = (x, z) => feet.bareAt(x, z);
  const mat = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.92 });
  const deckMat = mat.clone();
  deckMat.maskNode = bayer4(screenCoordinate.xy).greaterThanEqual(smoothstep(float(TERRACE_M[0]), float(TERRACE_M[1]), positionView.length()));
  let meshes: THREE.Mesh[] = [], row: StairsRow | null = null, lies = '', frame = 0;
  const clear = (): void => { for (const m of meshes) { scene.remove(m); m.geometry.dispose(); } meshes = []; };
  const show = (b: Boxes, m: THREE.Material, name: string): void => {
    if (!b.any) return;
    const mesh = new THREE.Mesh(b.build(), m);
    mesh.name = name; meshes.push(mesh); scene.add(mesh);
  };
  return {
    name: 'stairs', perFrame: true,
    update() {
      const r = stairsRow();
      if (r === row && frame++ % 45 !== 0) return;
      const now = r ? [0, 0.3, 0.6, 1].map((u) =>
        groundAt(r.foot[0] + (r.top[0] - r.foot[0]) * u, r.foot[1] + (r.top[1] - r.foot[1]) * u).toFixed(2)).join() : '';
      if (r === row && now === lies) return;
      row = r; lies = now;
      clear();
      const steps = new Boxes(), boards = new Boxes(), d = layDeck(groundAt);
      if (d) terrace(boards, d);
      if (r) stairs(steps, r, layStairs(r, groundAt), groundAt);
      show(steps, mat, 'stairs'); show(boards, deckMat, 'terrace');
    },
    dispose() { clear(); mat.dispose(); deckMat.dispose(); }
  };
}
