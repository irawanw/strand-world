/* vite.diagd2.config.ts - build diagD2.html into dist-diagd2/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-diagd2', emptyOutDir: true, rollupOptions: { input: 'diagD2.html' } }
});
