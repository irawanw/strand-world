/* vite.r2.config.ts - build r2.html (impostor march lab) into dist-r2/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-r2', emptyOutDir: true, rollupOptions: { input: 'r2.html' } },
  worker: { format: 'es' }
});
