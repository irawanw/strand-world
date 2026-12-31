/* vite.treelab.config.ts - builds the tree lab (treelab.html) on its own into dist-treelab/.
 * Purpose: keep the lab out of the game build, so shipping the game cannot change.
 * base './': the same build serves the 3060 shot server AND strand.example.com/oaklab/. */
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    outDir: 'dist-treelab',
    emptyOutDir: true,
    rollupOptions: { input: 'treelab.html' }
  },
  worker: { format: 'es' }
});
