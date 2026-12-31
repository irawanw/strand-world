/* reg.mjs - registers hook.mjs (see its header) via --import:
 *   node --no-deprecation --import <abs path>/reg.mjs <harness>.mjs
 * The register call must use this file's own URL so the hook resolves relative
 * to tools/pt/, wherever the harness itself lives. */
import { register } from 'node:module';
register('./hook.mjs', import.meta.url);
