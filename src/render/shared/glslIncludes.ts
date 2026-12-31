/* glslIncludes.ts - resolves `#include "dir/x.glsl"` markers in shader sources.
 *
 * Purpose: shared GLSL lives in chunk files under src/shaders/ (lib/ for chunks
 *   many materials share, grass/ etc. for one material's stages). A shader names
 *   a chunk by its path relative to src/shaders/, exactly as on disk.
 * Every .glsl under src/shaders/ is a chunk automatically (Vite glob): adding a
 *   file needs no registration here.
 * Inputs: raw text of a src/shaders/*.glsl file. Outputs: the same text with
 *   every marker replaced by the chunk source, recursively.
 * Invariants:
 *   - a chunk is expanded at most ONCE per shader (a once-guard): a chunk's
 *     uniforms and functions must be declared exactly once, so a diamond
 *     (ground and macro both wanting hextile) expands the second request to
 *     nothing. Include order still matters: a chunk must come after the
 *     chunks whose functions it calls.
 *   - an unknown chunk name throws here, instead of shipping a literal
 *     `#include` to the driver and failing far from the cause.
 * Twin: tools/glsl_check.mjs resolves the same markers from disk.
 * How to change safely: keep the key format identical to glsl_check's. */

const RAW = import.meta.glob('../../shaders/**/*.glsl', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>;

/** chunk name ("lib/fog.glsl", "grass/bladePlace.glsl") -> source */
const CHUNKS: Record<string, string> = Object.fromEntries(
  Object.entries(RAW).map(([file, src]) => [file.replace('../../shaders/', ''), src])
);

/** Resolve every `#include "..."` marker recursively (see the header). */
export function resolveGlsl(src: string, seen: Set<string> = new Set()): string {
  return src.replace(/#include "([^"]+)"/g, (_marker: string, name: string) => {
    if (seen.has(name)) return '';
    const chunk = CHUNKS[name];
    if (chunk === undefined) throw new Error(`resolveGlsl: unknown chunk "${name}"`);
    seen.add(name);
    return resolveGlsl(chunk, seen);
  });
}
