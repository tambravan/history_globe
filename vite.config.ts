import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:8787' } },
  // MapLibre alone is ~1 MB minified; splitting it buys nothing for a single-view app.
  build: { chunkSizeWarningLimit: 1600 },
});
