/* vite.sitrace.config.ts - P1 harness page (trace oracle) -> dist-sitrace/. */
import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist-sitrace', emptyOutDir: true, rollupOptions: { input: 'si_trace.html' } },
  worker: { format: 'es' }
});
