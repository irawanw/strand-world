/* vite.lab.config.ts - builds the plant lab (lab.html) on its own into dist-lab/.
 * Purpose: keep the lab out of the game build, so shipping the game cannot change. */
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022',
    outDir: 'dist-lab',
    emptyOutDir: true,
    rollupOptions: { input: 'lab.html' }
  }
});
