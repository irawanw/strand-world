/* vite.rtlab.config.ts - builds the RT lab (rtlab.html) into dist-rtlab/.
 * Copy of vite.treelab.config.ts with a different input/outDir. Keeps the lab out of the
 * game build, so shipping the game cannot change. base './' serves it from any path. */
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist-rtlab',
    emptyOutDir: true,
    rollupOptions: { input: 'rtlab.html' }
  },
  worker: { format: 'es' }
});
