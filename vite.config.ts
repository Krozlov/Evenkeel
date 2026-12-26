import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained HTML file: it can be hosted anywhere, or opened straight from disk with no server.
export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile()],
  build: { target: 'es2022', assetsInlineLimit: 1e8, chunkSizeWarningLimit: 2000 },
  // A classic script, because browsers refuse module workers on a page opened from disk.
  worker: { format: 'iife' },
});
