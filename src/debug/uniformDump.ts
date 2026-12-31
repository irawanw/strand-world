/* uniformDump.ts - every uniform of every ShaderMaterial in the scene, as plain
 * data, for `window.__STRAND.uniformDump()`.
 *
 * Why (R-F2i, planner 09:09): the lab hillside's FINAL terrain albedo is dark brown
 * while its floor colour is green and its density is full, so a value is lost
 * somewhere between the grass floor and the terrain output. URL kill flags are not
 * reaching the shaders on this build (planner: `&off=2` changed nothing; executor:
 * `tk=NOTEX` gave a byte-identical plate), so bisecting by kills proves nothing.
 * The one honest instrument left is the uniform block itself: dump it twice from
 * the same page state - lab armed and live - and diff the two lists.
 *
 * Output: one record per uniform, `{ m: material name, k: uniform name, v: value }`
 * with vectors, colours, matrices and typed arrays flattened to number arrays and
 * textures reduced to their size, so the diff is text and needs no GPU.
 *
 * How to change safely: keep it read-only. It must not touch any value, and it must
 * not allocate per frame - it is called once by a probe, never from update().
 * Values are NOT rounded: JSON prints a float exactly, and rounding would hide the
 * 1e-3 differences that matter here.
 */

/** one uniform slot, as three.js keeps them on a ShaderMaterial */
type UniformSlot = { readonly value: unknown };

/** Flatten a uniform value to JSON-safe data: numbers stay numbers, the three.js
 * maths objects become arrays, a texture becomes its size, anything unrecognised
 * becomes its type name so a wrong-typed binding still shows up in the diff. */
function flatten(value: unknown, deep: boolean): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => flatten(v, deep));
  if (ArrayBuffer.isView(value)) return deep ? `view ${summary(value as unknown as ArrayLike<number>)}` : `view ${String((value as { byteLength?: number }).byteLength ?? 0)}`;
  const o = value as Record<string, unknown>;
  if (typeof o.toArray === 'function') return (o as { toArray(): number[] }).toArray();
  if (typeof o.getHex === 'function') {
    const c = o as { r: number; g: number; b: number };
    return [c.r, c.g, c.b];
  }
  if (Array.isArray(o.elements)) return (o.elements as number[]).slice();
  if (typeof o.image === 'object' && o.image !== null) {
    const im = o.image as { width?: number; height?: number; data?: ArrayLike<number> };
    if (!deep) return `tex ${String(im.width ?? 0)}x${String(im.height ?? 0)}`;
    /* Size alone proved nothing: the lab bakes its own splat texture and both are
     * 1024x1024 (R-F2i, planner 09:09). The mean of the bytes is the cheapest
     * content fingerprint that needs no magic constant. */
    return `tex ${String(im.width ?? 0)}x${String(im.height ?? 0)} data ${summary(im.data)}`;
  }
  if (typeof o.value === 'number' && typeof o.unit === 'string') return o.value;
  return `<${typeof value}>`;
}

/** A cheap fingerprint of a byte or number buffer: length and mean. Equal values
 * mean the two buffers are probably identical; unequal values prove they differ. */
function summary(data: ArrayLike<number> | undefined): string {
  if (data === undefined) return 'none';
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += (data[i] ?? 0);
  return `${String(data.length)} mean ${String(sum / Math.max(1, data.length))}`;
}

/** Every ShaderMaterial uniform in the scene, deduplicated by material identity so
 * a shared material walked twice still appears once. */
/** Fingerprinting a byte buffer costs a pass over it, and the atlas textures run to tens
 * of megabytes - the whole-page evaluate died with `Target closed` on the first try.
 * So only the material named `terrain` (the one R-F2i is about) gets content hashes. */
/* Fingerprint `DEEP_MATERIAL`'s texture bytes; DEEP_UNIFORM narrows it to names
 * with that prefix and '' means all of them. The page never died on this - the
 * failures blamed on it were `ERR_MODULE_NOT_FOUND`: hab_uniforms.mjs copied
 * uniformDump.mjs to the box but not the lib/ it imports. The terrain's own
 * textures are the ones the lab bakes (uField, uMatAlbedo, uMatDetail, uMatSRAO),
 * and they are the same SIZE in both states, so only a content pass can tell them
 * apart. MEASURED: one texture (uSplatFloor's window, 4 MB) passes in well under a
 * second; ALL of the terrain's textures together take the page down (`Target
 * closed`) - so narrow DEEP_UNIFORM to one name per run, never ''. */
const DEEP_MATERIAL = 'terrain';
const DEEP_UNIFORM = 'uMat';

export function dumpShaderUniforms(scene: {
  traverse(cb: (o: object) => void): void;
}): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<object>();
  scene.traverse((obj) => {
    const mat = (obj as { material?: unknown }).material;
    const slots = Array.isArray(mat) ? mat : mat === undefined ? [] : [mat];
    for (const raw of slots) {
      const m = raw as { uniforms?: Record<string, UniformSlot>; name?: string };
      if (m.uniforms === undefined || seen.has(m)) continue;
      seen.add(m);
      const owner = m.name ?? (obj as { name?: string }).name ?? 'anon';
      for (const [key, slot] of Object.entries(m.uniforms)) {
        const deep = owner === DEEP_MATERIAL && (key === 'uField' || key.startsWith(DEEP_UNIFORM));
        out.push({ m: owner, k: key, v: flatten(slot.value, deep) });
      }
    }
  });
  return out;
}
