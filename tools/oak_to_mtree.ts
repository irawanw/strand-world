/* oak_to_mtree.ts - P0: export our procedural oak to SmartImposter's .mtree v2 + species JSON.
 * Purpose: give the REAL SmartImposter (the P0 quality oracle) the SAME oak the port targets.
 * Inputs: OAK_VARIANTS (seed, heightM) from bakePack. Outputs:
 *   assets/species/Tree_Oak_STRAND.mtree and .json.
 * Invariants: unique meshes are [wood (indexed), leaf (tier-0 3-D leaf template)]; parts are
 *   one identity wood part + one part per leaf instance whose 3x4 is stamped with EXACTLY
 *   oakLeaf.ts stampLeaf's heading/roll/spread/size math (h1/h2/h3 hashes included), so the
 *   exported tree is the tree our near mesh shows. Materials: 0 bark, 1 leaf. alpha:false
 *   (modelled leaves). How to change safely: changing the leaf math here must also change
 *   stampLeaf; gate with P0's impostor/mesh ratios and the L0/L1 oracle.
 */
import * as THREE from 'three';
import fs from 'node:fs';
import path from 'node:path';
import { buildTreeData, unpackLeaves } from '../src/render/shared/buildData';
import { defaultProfile } from '../src/config/trees/profile';
import { OAK_SC_TUBES_V1, OAK_SC_V1 } from '../src/config/oakSC';
import { buildSCTubes } from '../src/render/veg/scTubes';
import { OAK_LAB_LEAF } from '../src/config/oakLab';
import { leafTemplate, tierRow, hash12 } from '../src/render/veg/oakLeaf';
import { OAK_VARIANTS } from '../src/render/veg/pack/bakePack';
import { writeMtree, type MtreeMesh, type MtreePack, type MtreePart, type MtreeTree } from '../src/rtlab/si/mtree';

const OUT_DIR = path.resolve('assets/species');
const NAME = 'Tree_Oak_STRAND';
const MAT_BARK = 0, MAT_LEAF = 1;

function meshFromArrays(name: string, pos: ArrayLike<number>, nrm: ArrayLike<number>, uv: ArrayLike<number>,
                        idx: ArrayLike<number> | null, mat: number): MtreeMesh {
  const positions = Float32Array.from(pos), normals = Float32Array.from(nrm), uvs = Float32Array.from(uv);
  const v = positions.length / 3;
  if (normals.length !== v * 3 || uvs.length !== v * 2) throw new Error(`${name}: attribute length mismatch`);
  const indices = idx ? Uint32Array.from(idx) : Uint32Array.from({ length: v }, (_, i) => i);
  return { name, positions, normals, uvs, indices, materials: new Uint8Array(indices.length / 3).fill(mat) };
}

/** 3x4 column-major transform for one leaf instance (stampLeaf in oakLeaf.ts L265-294). */
function leafXform(it: ReturnType<typeof unpackLeaves>[number], row: typeof OAK_LAB_LEAF): Float32Array {
  const h1 = hash12(it.p[0]! * 13.7 + it.p[1]!, it.p[2]! * 7.9 + it.p[1]!);
  const h2 = hash12(it.p[2]! * 11.3 + it.p[0]!, it.p[1]! * 5.7 + it.p[0]!);
  const h3 = hash12(it.p[1]! * 17.3 + it.p[2]!, it.p[0]! * 9.1 - it.p[2]! * 3.3);
  const size = (it.size! * (1 + row.sizeJitter * (h3 - 0.5) * 2));
  const ch = Math.cos(row.heading * (h1 - 0.5) * 2), sh = Math.sin(row.heading * (h1 - 0.5) * 2);
  const cv = new THREE.Vector3(it.axis[0]!, it.axis[1]!, it.axis[2]!);
  const cu = new THREE.Vector3(it.u[0]!, it.u[1]!, it.u[2]!);
  const u = cu.clone().multiplyScalar(ch).addScaledVector(cv, sh);
  const v = cv.clone().multiplyScalar(ch).addScaledVector(cu, -sh);
  const w = new THREE.Vector3().crossVectors(u, v).normalize();
  const cr = Math.cos(row.roll * (h2 - 0.5) * 2), sr = Math.sin(row.roll * (h2 - 0.5) * 2);
  const axis = v.clone().multiplyScalar(cr).addScaledVector(w, sr).normalize();
  const face = w.clone().multiplyScalar(cr).addScaledVector(v, -sr).normalize();
  const cardH = it.size! * 3;
  const off = new THREE.Vector3((h1 - 0.5) * cardH * row.spread, (h2 - 0.5) * cardH * row.spread,
    (h3 - 0.5) * cardH * row.spread * 0.5)
    .applyMatrix3(new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeBasis(u, v, w)));
  // SI stores the 3x4 ROW-major (m[row*4 + col]); asset.rs from_cols(m[0],m[4],m[8]),
  // from_cols(m[1],m[5],m[9]), ... m[3],m[7],m[11] is the translation. This is also
  // exactly what megaplant_to_mtree.py writes with numpy's C-order tobytes().
  const t = new Float32Array(12);
  t.set([u.x * size, u.y * size, u.z * size, it.p[0]! + off.x], 0);
  t.set([axis.x * size, axis.y * size, axis.z * size, it.p[1]! + off.y], 4);
  t.set([face.x * size, face.y * size, face.z * size, it.p[2]! + off.z], 8);
  return t;
}

function transformPoint(m: Float32Array, x: number, y: number, z: number): [number, number, number] {
  return [m[0]! * x + m[1]! * y + m[2]! * z + m[3]!,
          m[4]! * x + m[5]! * y + m[6]! * z + m[7]!,
          m[8]! * x + m[9]! * y + m[10]! * z + m[11]!];
}

function main(): void {
  const only = process.env.OAK_VARIANT !== undefined ? [Number(process.env.OAK_VARIANT)] : OAK_VARIANTS.map((_, i) => i);
  const t0 = Date.now();
  const tpl = leafTemplate(tierRow(OAK_LAB_LEAF, 0));
  const allTrees: MtreeTree[] = [];
  const heights: number[] = [];
  const woods: MtreeMesh[] = [];
  const leafMesh: MtreeMesh = meshFromArrays('leaf_t0', tpl.pos, tpl.nrm, tpl.uv, null, MAT_LEAF);
  const leafMeshIx = only.length; // one wood mesh per variant, then the shared leaf template

  for (const vi of only) {
    const variant = OAK_VARIANTS[vi];
    if (!variant) throw new Error(`no OAK_VARIANTS[${vi}]`);
    const data = buildTreeData({ ...defaultProfile(), heightM: variant.heightM }, variant.seed);
    if (process.env.OAK_DIAG === '1') console.log(`DIAG oak-${vi} seed=${variant.seed} h=${variant.heightM} trunkR=${data.o.trunkRadiusM.toFixed(3)} ratio=${(data.o.trunkRadiusM / variant.heightM).toFixed(4)} leaves=${data.leafCount} woodTris=${data.sc.count}`);
    const o = { ...OAK_SC_V1, trunkRadiusM: data.o.trunkRadiusM, heightM: data.o.heightM };
    const wood = buildSCTubes(data.sc, OAK_SC_TUBES_V1, o, new THREE.Color(0.32, 0.26, 0.2)).geo;
    const wp = wood.getAttribute('position'), wn = wood.getAttribute('normal'), wu = wood.getAttribute('uv');
    const wi = wood.getIndex();
    // A1 BUG 1: build a wood mesh for EACH variant. Previously `if (woodMesh)` shared
    // variant-0's skeleton across all four trees, so big crowns floated over a small trunk
    // and every variant looked alike. Mesh index = this variant's position in `woods`.
    const woodMeshIx = woods.length;
    woods.push(meshFromArrays(`wood-${vi}`, wp.array as Float32Array, wn.array as Float32Array,
      wu.array as Float32Array, wi ? Array.from(wi.array) : null, MAT_BARK));
    const items = unpackLeaves(data.leaves);
    const parts: MtreePart[] = [{ mesh: woodMeshIx, xform: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]) }];
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    const acc = (p: ArrayLike<number>, stride: number, m?: Float32Array): void => {
      for (let i = 0; i < p.length; i += stride) {
        const q = m ? transformPoint(m, p[i]!, p[i + 1]!, p[i + 2]!) : [p[i]!, p[i + 1]!, p[i + 2]!];
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, q[k]!); hi[k] = Math.max(hi[k]!, q[k]!); }
      }
    };
    acc(wp.array as Float32Array, 3);
    // A1 BUG 2: export EVERY leaf. Stride 3 was a tuning knob that dropped 2/3 of the
    // crown to force treestats into SI's band; it is not allowed (and made a speckled
    // crown). Report the honest ratios with all leaves; if they are out of band the
    // cause is elsewhere (baked AO/visibility), not the asset.
    for (const it of items) {
      const m = leafXform(it, OAK_LAB_LEAF);
      parts.push({ mesh: leafMeshIx, xform: m });
      // bounds via the template bbox, transformed (exact enough for SI's centre/radius).
      for (let i = 0; i < tpl.pos.length; i += 3) {
        const q = transformPoint(m, tpl.pos[i]!, tpl.pos[i + 1]!, tpl.pos[i + 2]!);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, q[k]!); hi[k] = Math.max(hi[k]!, q[k]!); }
      }
    }
    allTrees.push({ name: `oak-${vi}`, bmin: lo as [number, number, number], bmax: hi as [number, number, number], parts });
    heights.push(+(hi[1]! - lo[1]!).toFixed(3));
    console.log(`oak-${vi} seed=${variant.seed} h=${variant.heightM}: ${items.length} leaves, ${parts.length} parts, ` +
      `bounds ${lo.map((v) => v.toFixed(2))} .. ${hi.map((v) => v.toFixed(2))}`);
    wood.dispose();
  }

  const pack: MtreePack = { meshes: [...woods, leafMesh], trees: allTrees };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const bytes = writeMtree(pack);
  fs.writeFileSync(path.join(OUT_DIR, `${NAME}.mtree`), bytes);
  const desc = {
    species: NAME, kind: 'tree', alpha: false,
    // SI's textures.rs decodes PNG only (Invalid PNG signature on JPEG), so the bark
    // maps shipped next to the .json are PNG copies of our CC0 eztree bark scans.
    textures: { foliage_ca: null, foliage_nt: null, bark_c: 'textures/bark_c.png', bark_nah: 'textures/bark_nah.png' },
    leaf_tint: [0.5, 0.5, 0.5], bark_tint: [0.5, 0.5, 0.5], translucency_tint: [0.21, 0.27, 0.12],
    variants: allTrees.map((t) => t.name), height: heights
  };
  fs.writeFileSync(path.join(OUT_DIR, `${NAME}.json`), JSON.stringify(desc, null, 1));
  console.log(`wrote ${NAME}.mtree (${(bytes.length / 1048576).toFixed(2)} MB, ${bytes.length} bytes) + .json in ${(Date.now() - t0) / 1000}s`);
}
main();
