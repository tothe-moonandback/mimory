import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));

/**
 * pdf.js fetches character maps, fallback fonts and image decoders at runtime.
 * They are copied into public/pdfjs so scanned, Arabic and CJK PDFs render
 * in dev, in production and offline.
 */
function pdfjsAssets(): Plugin {
  return {
    name: 'pdfjs-assets',
    buildStart() {
      const from = resolve(root, 'node_modules/pdfjs-dist');
      const to = resolve(root, 'public/pdfjs');
      mkdirSync(to, { recursive: true });
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
        const source = resolve(from, dir);
        const target = resolve(to, dir);
        if (existsSync(source) && !existsSync(target)) cpSync(source, target, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), pdfjsAssets()],
  worker: { format: 'es' },
  build: { target: 'safari16.4', chunkSizeWarningLimit: 1500 },
});
