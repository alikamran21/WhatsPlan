// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro (build-only using cloudflare as a default target),
//     componentTagger (dev-only), VITE_* env injection, @ path alias, React/TanStack dedupe,
//     error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

// Dev only: the API (server/, port 4000) is served on the same origin as the
// app, exactly like production behind nginx, so the session cookie and
// Socket.IO work without CORS. Override the target with API_PROXY_TARGET.
const apiTarget = process.env.API_PROXY_TARGET || "http://localhost:4000";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  // Build a self-contained Node server (.output/server/index.mjs) instead of the
  // default Cloudflare Worker target, so it runs under `node` on the VM.
  nitro: { preset: "node-server" },
  vite: {
    server: {
      port: 8080,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: false },
        "/socket.io": { target: apiTarget, ws: true, changeOrigin: false },
      },
    },
  },
});
