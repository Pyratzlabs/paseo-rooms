import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const e2eeSmoke = process.env.PASEO_E2EE_SMOKE === "1";
// Pin the same file imported as a Vite asset by RoomLink. A filename hash
// identifies a build, but is not a cryptographic integrity check.
const connectorHash = e2eeSmoke
  ? ""
  : createHash("sha256")
      .update(
        readFileSync(
          new URL(
            "../../room-connector/dist/paseo-rooms-connector.cjs",
            import.meta.url,
          ),
        ),
      )
      .digest("hex");

/**
 * The public relay owns the shared-room shell and its hashed Vite assets.
 * Dynamic room data still goes through the token-scoped API and WebSocket
 * routes, but the UI bundle itself is safe to cache at a public /assets path.
 */
export default defineConfig({
  root: import.meta.dirname,
  define: { __ROOMS_CONNECTOR_SHA256__: JSON.stringify(connectorHash) },
  base: process.env.PASEO_ROOMS_WEB_BASE ?? "/",
  // Resolve the public E2EE export to the same shipped artifact for both the
  // browser bundle and Node runtime in one audited compatibility seam.
  resolve: {
    alias: {
      "@getpaseo/relay/e2ee": require.resolve("@getpaseo/relay/e2ee"),
    },
  },
  plugins: [react()],
  build: {
    outDir: resolve(
      import.meta.dirname,
      e2eeSmoke ? "../.e2ee-smoke" : "../public",
    ),
    // Production assets share their output directory; the isolated smoke build
    // must start empty so a stale ignored artifact cannot satisfy its test.
    emptyOutDir: e2eeSmoke,
    rollupOptions: {
      input: resolve(
        import.meta.dirname,
        e2eeSmoke ? "src/e2ee-smoke.ts" : "room.html",
      ),
    },
  },
});
