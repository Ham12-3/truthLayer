import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: '',
  esbuild: {
    // React 18 automatic JSX runtime — no per-file React import needed.
    jsx: 'automatic',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'chrome116',
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        popup: resolve(here, 'popup.html'),
        offscreen: resolve(here, 'offscreen.html'),
        sidepanel: resolve(here, 'sidepanel.html'),
        'service-worker': resolve(here, 'src/service-worker.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: '[name].js',
        assetFileNames: '[name][extname]',
      },
    },
  },
});
