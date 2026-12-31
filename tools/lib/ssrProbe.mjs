/* ssrProbe.mjs — boot STRAND modules in Node for the analysis probes.
 * Purpose: every `probe_*.mjs` / `scan_*.mjs` that reasons about the real field
 * repeated the same Vite SSR bootstrap: create a middleware server, load
 * createField + demMap (+ a few configs), close it, decode `public/dem`, build a
 * height field and (often) MaterialFields. This module names that once.
 * Inputs: a seed, an optional map of extra `name -> /src/...` modules, and an
 * optional DEM path.
 * Outputs: the loaded modules plus `height`; `loadProbe()` also returns `fields`
 * and the `{ height, fields, seaLevelM }` object the scatter rules expect.
 * Invariants: the SSR server is closed on every path (a leaked server keeps the
 * process alive); the DEM bytes are copied out of the Buffer, not aliased.
 * How to change safely: add a module to the `extra` map at the call site, not a
 * second bootstrap here. These probes run in plain Node (no Chrome).
 */
import fs from 'node:fs';
import { createServer } from 'vite';

const FIELD_MODULES = {
  HM: '/src/world/height/createField.ts',
  DM: '/src/world/dem/demMap.ts'
};

/** Read the baked DEM and return an ArrayBuffer the decoders can own. */
export function readDemBytes(demPath = 'public/dem/isafjordur.bin') {
  const file = fs.readFileSync(demPath);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
}

/** Create the SSR server, load every module, and always close it. */
export async function loadModules(modules) {
  const server = await createServer({ server: { middlewareMode: true }, logLevel: 'silent' });
  try {
    const out = {};
    for (const [key, modulePath] of Object.entries(modules)) {
      out[key] = await server.ssrLoadModule(modulePath);
    }
    return out;
  } finally {
    await server.close();
  }
}

/** Load the height field plus any extra modules. */
export async function loadHeightField({ seed = 7, extra = {}, demPath } = {}) {
  const mods = await loadModules({ ...FIELD_MODULES, ...extra });
  const height = mods.HM.createHeightField(seed, mods.DM.decodeDem(readDemBytes(demPath)));
  return { ...mods, height };
}

/** Load the height field, MaterialFields, and the scatter probe object. */
export async function loadProbe({ seed = 7, modules = {}, demPath } = {}) {
  const mods = await loadHeightField({
    seed,
    demPath,
    extra: {
      FM: '/src/world/materials/fields.ts',
      WV: '/src/config/water.ts',
      ...modules
    }
  });
  const fields = new mods.FM.MaterialFields(seed, mods.height);
  return {
    ...mods,
    fields,
    probe: { height: mods.height, fields, seaLevelM: mods.WV.WATER_V1.seaLevelM }
  };
}

/** Walk the instances a scatter generator placed in one cell, calling `fn(index,
 * distanceM)` for those within `r`. The `out` layout is 12 floats per instance;
 * x is [0] and z is [1] (the same layout the core uses). */
export function forEachNear(out, count, x, z, r, fn) {
  for (let i = 0; i < count; i++) {
    const px = out[i * 12] ?? 0;
    const pz = out[i * 12 + 1] ?? 0;
    const d = Math.hypot(px - x, pz - z);
    if (d > r) continue;
    fn(i, d);
  }
}

/** The tree scatter config, placeholder variant sizes, and the generator. The
 * sizes only move the sink/crumb gates until the ez-tree bake exists. */
export function treeSetup({ seed, SC, TR, probe }) {
  const cfg = SC.SCATTER_V1.tree;
  const sizes = [7.5, 6.8, 15.5, 16.5, 9.8, 9.2].map((h, i) => ({
    heightM: h,
    acrossM: i < 2 ? h * 0.45 : i < 4 ? h * 0.42 : h * 1.1
  }));
  return { cfg, sizes, tree: TR.createTreeScatter(seed, sizes.length, sizes, probe) };
}

/** Camera-convention forward on the XZ plane (yaw 0 faces -Z). */
export const forward = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];

/** Ground slope in degrees at (x,z), from 1 m central differences. */
export function slopeDegAt(height, x, z) {
  const e = 1;
  const dx = (height.heightAt(x + e, z) - height.heightAt(x - e, z)) / (2 * e);
  const dz = (height.heightAt(x, z + e) - height.heightAt(x, z - e)) / (2 * e);
  return (Math.atan(Math.hypot(dx, dz)) * 180) / Math.PI;
}
