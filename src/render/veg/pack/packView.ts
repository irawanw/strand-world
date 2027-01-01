/* packView.ts - `?packview=oak/0` debug view: wood + ALL leaf instances + baked atlas card.
 *
 * Purpose: the one-plate review gate for a baked pack (plan C2). Renders the indexed wood, every
 * leaf as a small instanced blade (the v2 LEAF_INSTANCED model), and one atlas frame, with plain
 * unlit materials so shape/density are judged without runtime lighting. Uses ?poc=1's empty square.
 * Invariants: no game state mutated except the review pose; lab-only URL flag.
 * How to change safely: this is a lab view only — never armed without the URL flag. */
import { pageSearch } from '../../../core/pageSearch';
import * as THREE from 'three';
import type { App } from '../../../app/App';
import { loadPack } from './packLoader';

export async function mountPackView(app: App): Promise<void> {
  const spec = new URLSearchParams(pageSearch()).get('packview');
  if (!spec) return;
  const [kind, vs] = spec.split('/');
  const variant = Number(vs ?? 0) || 0;
  const base = `${import.meta.env.BASE_URL}packs`;
  console.info('[packview] loading', base, kind, variant);
  const pack = await loadPack(base, kind ?? 'oak', variant);
  console.info('[packview] loaded wood', pack.wood.getAttribute('position').count, 'leaves', pack.leaves.count);

  const group = new THREE.Group();
  // Wood: indexed geometry, plain bark colour.
  const woodMesh = new THREE.Mesh(pack.wood, new THREE.MeshBasicMaterial({
    color: 0x5a4632, side: THREE.DoubleSide
  }));
  group.add(woodMesh);

  // ALL leaves as one instanced plane per record (v2: no triangle expansion).
  const n = pack.leaves.count;
  const blade = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.22, 0.16),
    new THREE.MeshBasicMaterial({ color: 0x3d6b1c, side: THREE.DoubleSide }),
    n
  );
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.set(pack.leaves.pos[i * 3]!, pack.leaves.pos[i * 3 + 1]!, pack.leaves.pos[i * 3 + 2]!);
    q.set(pack.leaves.quat[i * 4]!, pack.leaves.quat[i * 4 + 1]!, pack.leaves.quat[i * 4 + 2]!, pack.leaves.quat[i * 4 + 3]!);
    const sc = 0.6 + pack.leaves.data[i * 4]! * 0.8;
    s.set(sc, sc, sc);
    m.compose(v, q, s);
    blade.setMatrixAt(i, m);
  }
  blade.instanceMatrix.needsUpdate = true;
  blade.frustumCulled = false;
  group.add(blade);

  // One baked atlas frame on a card to the right (first of 8 azimuths).
  pack.albedo.repeat.set(1 / pack.meta.atlas.frames, 1);
  const card = new THREE.Mesh(
    new THREE.PlaneGeometry(12, 12),
    new THREE.MeshBasicMaterial({ map: pack.albedo, side: THREE.DoubleSide, transparent: true })
  );
  card.position.set(20, 6, 0);
  group.add(card);

  group.position.set(-3000, 3, -700);
  app.scene.add(group);
  // three's yaw=0 looks down -Z; the stage is 60 m NORTH of this camera.
  app.setPose({ x: -3000, z: -640, y: 10, yaw: 0, pitch: -0.06, timeOfDay: 0.7582 });
}
