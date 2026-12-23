import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { evidence } from './build/evidence';
import { site } from './build/site';

// The Content-Security-Policy is a response header (public/_headers), not a <meta> tag: a
// meta policy cannot be loosened by a header, and `hush ui` serves this same build with a
// header that lets the page reach the printer.
export default defineConfig({
  // Relative asset URLs, so the build works from any path and from a preview link.
  base: './',
  plugins: [react(), evidence(fileURLToPath(new URL('../../verify', import.meta.url))), site()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false },
  server: { port: 5199, strictPort: true },
  preview: { port: 5199, strictPort: true },
});
