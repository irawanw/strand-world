/* vite.r2int.config.ts - build r2int.html (march on raster front ids) into dist-r2int/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-r2int', emptyOutDir: true, rollupOptions: { input: 'r2int.html' } },
  worker: { format: 'es' }
});
