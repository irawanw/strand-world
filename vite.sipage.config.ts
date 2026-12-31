/* vite.sipage.config.ts - P2 page -> dist-sipage/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-sipage', emptyOutDir: true, rollupOptions: { input: 'si.html' } },
  worker: { format: 'es' }
});
