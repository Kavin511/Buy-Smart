import { defineConfig } from 'vite';
import { resolve } from 'node:path';

/**
 * The content script is built separately, as a single self-contained IIFE.
 *
 * Content scripts are not ES modules: the browser injects them as classic
 * scripts, so any `import` — including a code-split chunk Vite would emit on
 * its own — fails at runtime. `inlineDynamicImports` plus the `iife` format
 * guarantees one file with nothing to resolve.
 */
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: true,
    lib: {
      entry: resolve(import.meta.dirname, 'src/content/index.ts'),
      formats: ['iife'],
      name: 'BuySmartContent',
      fileName: () => 'content.js',
    },
    rollupOptions: { output: { inlineDynamicImports: true, extend: true } },
  },
});
