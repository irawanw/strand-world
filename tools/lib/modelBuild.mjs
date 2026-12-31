/* modelBuild.mjs — turn a glTF rock scene into welded, decimated LOD meshes.
 * Purpose: the geometry half of tools/fetch_models.mjs. Keeping it here leaves
 * the fetch script about downloading, pinning and the licence table.
 * Inputs: gltf-transform nodes/primitives, a target triangle count, and an
 * output path for the GLB.
 * Outputs: compacted typed arrays per rock, a written GLB, and per-rock triangle
 * stats; the caller prints progress.
 * Invariants: every LOD gets a COPY of the arrays (two Documents must never share
 * one buffer); a welded primitive is only simplified when it exceeds the target;
 * orphaned accessors are disposed so the GLB writer cannot pack the originals.
 * How to change safely: LOD_ERROR is a safety stop, not the driver - the triangle
 * ratio binds first. A new stage goes inside addRock, before the node is created.
 */
import fs from 'node:fs';
import { Document, NodeIO } from '@gltf-transform/core';
import { weldPrimitive } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';

/** The simplifier's error budget: meshoptimizer's normalised units (a fraction
 * of the mesh extent), so 0.02 is ~2 cm on a 1 m rock - well under what the 1K
 * normal map already shows. It is a SAFETY stop, not the driver: the triangle
 * ratio binds first (measured on `boulder_01`: 2500 tris at 7.8e-3 error). */
const LOD_ERROR = 0.02;

/** Strip the material/texture graph so NodeIO only ever touches the .bin (the
 * maps are downloaded separately and bound by the renderer, so the gltf's own
 * material is dead weight - and its texture files are not on disk). */
export function stripMaterial(gltfPath) {
  const j = JSON.parse(fs.readFileSync(gltfPath, 'utf8'));
  for (const mesh of j.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) delete prim.material;
  }
  delete j.materials;
  delete j.textures;
  delete j.images;
  delete j.samplers;
  const out = gltfPath.replace(/\.gltf$/, '_geom.gltf');
  fs.writeFileSync(out, JSON.stringify(j));
  return out;
}

/** Column-major mat4 (gltf-transform's getWorldMatrix) applied to a point. */
function xformPoint(m, p, o) {
  o[0] = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  o[1] = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  o[2] = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
}

function xformDir(m, p, o) {
  o[0] = m[0] * p[0] + m[4] * p[1] + m[8] * p[2];
  o[1] = m[1] * p[0] + m[5] * p[1] + m[9] * p[2];
  o[2] = m[2] * p[0] + m[6] * p[1] + m[10] * p[2];
}

/** One scene node -> one merged, world-transformed, base-centred rock. */
export function extractRock(node) {
  const mesh = node.getMesh();
  if (!mesh) return null;
  const m = node.getWorldMatrix();
  const pos = [];
  const nrm = [];
  const uv = [];
  const idx = [];
  const p = [0, 0, 0];
  const n = [0, 0, 0];
  for (const prim of mesh.listPrimitives()) {
    const P = prim.getAttribute('POSITION');
    const N = prim.getAttribute('NORMAL');
    const T = prim.getAttribute('TEXCOORD_0');
    if (!P || !N || !T) throw new Error(`${node.getName()}: missing POSITION/NORMAL/TEXCOORD_0`);
    const base = pos.length / 3;
    const pa = P.getArray();
    const na = N.getArray();
    const ta = T.getArray();
    const ps = P.getSparse() ? null : P.getNormalized();
    if (ps) throw new Error(`${node.getName()}: normalized POSITION unsupported`);
    for (let i = 0; i < P.getCount(); i++) {
      xformPoint(m, [pa[i * P.getElementSize()], pa[i * P.getElementSize() + 1], pa[i * P.getElementSize() + 2]], p);
      pos.push(p[0], p[1], p[2]);
      xformDir(m, [na[i * N.getElementSize()], na[i * N.getElementSize() + 1], na[i * N.getElementSize() + 2]], n);
      const l = Math.hypot(n[0], n[1], n[2]) || 1;
      nrm.push(n[0] / l, n[1] / l, n[2] / l);
      uv.push(ta[i * T.getElementSize()], ta[i * T.getElementSize() + 1]);
    }
    const I = prim.getIndices();
    if (!I) throw new Error(`${node.getName()}: non-indexed primitive`);
    const ia = I.getArray();
    for (let i = 0; i < I.getCount(); i++) idx.push(base + ia[i]);
  }
  // Re-centre: XZ bbox centre at the origin, lowest vertex at y = 0, so the
  // instance matrix's translate(x, -sink, z) buries exactly `sink` metres.
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i] < minX) minX = pos[i];
    if (pos[i] > maxX) maxX = pos[i];
    if (pos[i + 1] < minY) minY = pos[i + 1];
    if (pos[i + 1] > maxY) maxY = pos[i + 1];
    if (pos[i + 2] < minZ) minZ = pos[i + 2];
    if (pos[i + 2] > maxZ) maxZ = pos[i + 2];
  }
  const cx = 0.5 * (minX + maxX);
  const cz = 0.5 * (minZ + maxZ);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] -= cx;
    pos[i + 1] -= minY;
    pos[i + 2] -= cz;
  }
  return {
    name: safeName(node.getName()),
    pos: new Float32Array(pos),
    nrm: new Float32Array(nrm),
    uv: new Float32Array(uv),
    idx: new Uint32Array(idx),
    heightM: maxY - minY,
    radiusM: 0.5 * Math.hypot(maxX - minX, maxZ - minZ)
  };
}

/** Node names come from Blender ("rock_moss_set_01_rock01"); keep them flat. */
function safeName(n) {
  return (n || 'rock').replace(/[^a-zA-Z0-9_]/g, '_').replace(/\.00\d$/, '');
}

/** Decimate a welded primitive to `targetTris`, returning compacted arrays.
 * `Permissive` is the point: photogrammetry shells are full of non-manifold
 * edges and the default simplifier treats every one of them as locked, so
 * `boulder_01` refused to drop below 54k of its 66k triangles at ANY error
 * budget. Permissive allows collapses across those edges (measured: 2500 tris
 * at 7.8e-3 normalised error, about 7 mm on a 1.8 m boulder). `compactMesh`
 * rewrites the index list into first-use order and hands back a per-vertex
 * remap, which is how the unused vertices get dropped from the buffer. */
function decimate(prim, targetTris) {
  const idx = prim.getIndices().getArray();
  const pos = prim.getAttribute('POSITION').getArray();
  const nrm = prim.getAttribute('NORMAL').getArray();
  const uv = prim.getAttribute('TEXCOORD_0').getArray();
  const [simp] = MeshoptSimplifier.simplify(idx, pos, 3, targetTris * 3, LOD_ERROR, [
    'Permissive'
  ]);
  // compactMesh rewrites `simp` in place into first-use order and returns
  // [per-vertex remap (old index -> new index), unique vertex count].
  const [remap, unique] = MeshoptSimplifier.compactMesh(simp);
  const cpos = new Float32Array(unique * 3);
  const cnrm = new Float32Array(unique * 3);
  const cuv = new Float32Array(unique * 2);
  for (let v = 0; v < remap.length; v++) {
    const d = remap[v];
    if (d >= unique) continue;
    cpos.set(pos.subarray(v * 3, v * 3 + 3), d * 3);
    cnrm.set(nrm.subarray(v * 3, v * 3 + 3), d * 3);
    cuv.set(uv.subarray(v * 2, v * 2 + 2), d * 2);
  }
  return { pos: cpos, nrm: cnrm, uv: cuv, idx: simp };
}

/** A one-primitive mesh in `doc`, welded + simplified to `targetTris`. Each
 * LOD gets a COPY of the arrays: weld/simplify hand new typed arrays back, and
 * two Documents must never share one buffer. */
function addRock(doc, buffer, rock, targetTris) {
  const acc = (type, array) => doc.createAccessor(buffer).setType(type).setArray(array);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', acc('VEC3', rock.pos.slice()))
    .setAttribute('NORMAL', acc('VEC3', rock.nrm.slice()))
    .setAttribute('TEXCOORD_0', acc('VEC2', rock.uv.slice()))
    .setIndices(acc('SCALAR', rock.idx.slice()));
  weldPrimitive(prim, {});
  let out = prim.getIndices().getCount() / 3;
  if (out > targetTris) {
    const g = decimate(prim, targetTris);
    out = g.idx.length / 3;
    prim.setAttribute('POSITION', acc('VEC3', g.pos))
      .setAttribute('NORMAL', acc('VEC3', g.nrm))
      .setAttribute('TEXCOORD_0', acc('VEC2', g.uv))
      .setIndices(acc('SCALAR', g.idx));
  }
  if (out > targetTris * 1.5) {
    process.stdout.write(
      `  WARN ${rock.name}: ${out} tris after simplify, target ${targetTris} ` +
        `- raise LOD_ERROR or pick another scan\n`
    );
  }
  const node = doc.createNode(rock.name).setMesh(doc.createMesh(rock.name).addPrimitive(prim));
  return { node, tris: out };
}

export async function buildGlb(outPath, rocks, targetTris) {
  const doc = new Document();
  // The writer needs one buffer to pack every accessor into (a GLB has no
  // external .bin), and it must exist before the accessors are made.
  const buffer = doc.createBuffer();
  const scene = doc.createScene('rocks');
  const stats = [];
  for (const rock of rocks) {
    const s = addRock(doc, buffer, rock, targetTris);
    scene.addChild(s.node);
    stats.push({ name: rock.name, tris: s.tris });
  }
  // weld/simplify hand back NEW accessors and leave the ones they consumed behind,
  // and the GLB writer packs every accessor still in the root, orphaned or not:
  // without this sweep the LOD1 file carried the 67k-triangle originals too
  // (7.2 MB for 6.5k triangles). `dispose()` is what drops it from the root -
  // `detach()` only cuts non-Root parents, so on an orphan it does nothing.
  for (const acc of doc.getRoot().listAccessors()) {
    if (acc.listParents().every((p) => p === doc.getRoot())) acc.dispose();
  }
  const io = new NodeIO();
  await io.write(outPath, doc);
  return stats;
}

