/* tsResolve.mjs - let Node load the repo's extensionless TypeScript imports.
 *
 * Why: the app is bundled (tsconfig moduleResolution "bundler"), so src/*.ts files import each
 * other as './scGrid'. Node's ESM loader insists on a full specifier, so a headless tool that
 * imports the SHIPPED generator (tools/oak_sc_probe.mjs) dies with ERR_MODULE_NOT_FOUND. This
 * hook retries the relative specifier with `.ts` (then `/index.ts`) and changes nothing else.
 *
 * Usage:  node --experimental-strip-types --import ./tools/tsResolve.mjs tools/oak_sc_probe.mjs
 * How to change safely: only relative specifiers are touched, and only after a real failure, so
 * package imports and existing resolution behave exactly as before. */
import { register } from 'node:module';

register(
  'data:text/javascript,' + encodeURIComponent(`
export async function resolve(specifier, context, next) {
  try { return await next(specifier, context); } catch (e) {
    if (specifier.startsWith('.')) {
      for (const ext of ['.ts', '/index.ts']) {
        try { return await next(specifier + ext, context); } catch { /* keep looking */ }
      }
    }
    throw e;
  }
}`),
  import.meta.url
);
