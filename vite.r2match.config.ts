/* vite.r2match.config.ts - build r2match.html (X5 mesh reference) into dist-r2match/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-r2match', emptyOutDir: true, rollupOptions: { input: 'r2match.html' } }
});
