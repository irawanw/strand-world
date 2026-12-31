/* vite.si.config.ts - P0: bundle tools/oak_to_mtree.ts for Node (TS, extensionless imports,
 * three.js, ?raw config JSON) into a single ESM file the local Node can run. */
import { defineConfig } from 'vite';
export default defineConfig({
  build: {
    ssr: 'tools/oak_to_mtree.ts',
    outDir: 'dist-si-tools',
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: { output: { format: 'es' } }
  }
});
