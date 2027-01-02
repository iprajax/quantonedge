import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const chartPage = new URL('./public/viz/viz.html', import.meta.url);

export default defineConfig({
  // The chart page's address changes when the page does, so no browser keeps an old one. npm run sync:viz writes the page.
  define: { __VIZ_VERSION__: JSON.stringify(existsSync(chartPage) ? createHash('sha256').update(readFileSync(chartPage)).digest('hex').slice(0, 10) : '') },
  base: '/quantonedge/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) return 'react';
          if (id.includes('node_modules/lucide-react')) return 'icons';
          // The terminal engine and the anomaly library are loaded on demand (src/term/engineLoader.ts) and get their own
          // chunks from that. Naming them here would pull every helper they share with the app into the first download.
          if (id.includes('/src/ai/')) return 'ai-runtime';
        },
      },
    },
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // The audit suite runs every command against the full data set (4–5 s a test on its own); the default 5 s limit
    // fails it whenever other files run beside it.
    testTimeout: 20_000,
  },
});
