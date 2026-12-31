/* vite.r2demo.config.ts - build r2demo.html (D2 forest demo) into dist-r2demo/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-r2demo', emptyOutDir: true, rollupOptions: { input: 'r2demo.html' } },
  worker: { format: 'es' }
});
