import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.API_URL ?? 'http://localhost:8787';

// Proxy so the browser sees a single origin and CORS never enters the picture
// locally. `preview` needs its own copy: it serves the production bundle and
// does not inherit `server.proxy`, so without this the built app 404s on /v1.
const proxy = {
  '/v1': { target: apiTarget, changeOrigin: true },
  '/r': { target: apiTarget, changeOrigin: true },
  '/health': { target: apiTarget, changeOrigin: true },
};

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy },
  preview: { port: 4173, proxy },
  build: {
    outDir: 'dist',
    // 'hidden' still emits maps — so they can be uploaded to an error reporter —
    // but does not reference them from the bundle. Plain `true` publishes the
    // entire original source to anyone who opens devtools.
    sourcemap: 'hidden',
  },
});
