/* vite.r1c.config.ts - build r1c.html into dist-r1c/. Same pattern as vite.rtlab.config.ts. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-r1c', emptyOutDir: true, rollupOptions: { input: 'r1c.html' } },
  worker: { format: 'es' }
});
