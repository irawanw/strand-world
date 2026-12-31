/* vite.bakepage.config.ts - P3 bake page -> dist-bakepage/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-bakepage', emptyOutDir: true, rollupOptions: { input: 'bake.html' } },
  worker: { format: 'es' }
});
