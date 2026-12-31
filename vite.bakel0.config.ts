/* vite.bakel0.config.ts - build bakel0.html (X5e atlas re-bake) into dist-bakel0/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-bakel0', emptyOutDir: true, rollupOptions: { input: 'bakel0.html' } }
});
