// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8001';

export default defineConfig({
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(version) },
  plugins: [
    {
      // `package.json` stays the only version source. `src/api/types.ts` still hardcodes
      // `APP_VERSION` for every consumer of that shared module, so point it at the injected
      // value during the build instead of editing the module.
      name: 'cocodot-app-version',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/api/types.ts')) return;
        const updated = source.replace(
          /^export const APP_VERSION = ('[^']*'|"[^"]*");$/m,
          'export const APP_VERSION = import.meta.env.VITE_APP_VERSION;',
        );
        return updated === source ? null : updated;
      },
    },
    react(),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) return;
          if (normalized.includes('/node_modules/maplibre-gl/')) {
            return 'vendor-maplibre';
          }
          if (normalized.includes('/node_modules/jszip/')) {
            return 'vendor-jszip';
          }
          if (
            normalized.includes('/node_modules/motion/') ||
            normalized.includes('/node_modules/framer-motion/') ||
            normalized.includes('/node_modules/@number-flow/')
          ) {
            return 'vendor-motion';
          }
          if (normalized.includes('/node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: {
      allow: ['..'],
    },
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/_AMapService': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/_AMapService': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
});
