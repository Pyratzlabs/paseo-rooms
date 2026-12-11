import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, ".pages-site");
// The Pages and relay builds use different URL bases. An isolated build also
// keeps stale assets from a previous local build out of the public artifact.
const source = mkdtempSync(path.join(tmpdir(), "paseo-rooms-pages-"));
try {
  execFileSync(
    "npm",
    [
      "run",
      "build:web",
      "--workspace",
      "@paseo-rooms/relay-web",
      "--",
      "--outDir",
      source,
    ],
    {
      cwd: root,
      stdio: "inherit",
      env: {
        ...process.env,
        PASEO_ROOMS_WEB_BASE: "/paseo-rooms/",
        VITE_PASEO_ROOMS_RELAY_ORIGIN:
          process.env.VITE_PASEO_ROOMS_RELAY_ORIGIN ??
          "https://paseo-rooms.pyratz.com",
      },
    },
  );
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output);
  // Explicit allowlist: never publish local data or host-side plugin artifacts.
  cpSync(path.join(source, "room.html"), path.join(output, "index.html"));
  cpSync(path.join(source, "room.html"), path.join(output, "404.html"));
  cpSync(path.join(source, "assets"), path.join(output, "assets"), {
    recursive: true,
  });
  writeFileSync(path.join(output, ".nojekyll"), "");
} finally {
  rmSync(source, { recursive: true, force: true });
}
