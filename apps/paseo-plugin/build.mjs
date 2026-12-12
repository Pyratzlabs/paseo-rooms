import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// Paseo accepts local modules only under client/, server/, or shared/.
// Bundle the workspace sources (including the matching room server) into those
// runtime directories before Paseo compiles the root entries. Keep host-provided
// modules external so hooks, RPCs, and schemas use Paseo's own runtime instances.
export async function buildPlugin(outdir = root, { legacy = false } = {}) {
  const release = JSON.parse(
    await readFile(root + "apps/paseo-plugin/release.json", "utf8"),
  );
  // Directory updates keep their original manifest. Give those hosts a
  // separate build whose worker, server and marker all match that manifest.
  const plugins = [];
  if (legacy) {
    const range = ">=0.20.3 <0.21.0";
    if (!release.paseo.split(" || ").includes(range))
      throw new Error("Legacy Paseo is no longer supported.");
    release.paseo = range;
    plugins.push({
      name: "legacy-plugin-manifest",
      setup(builder) {
        builder.onLoad({ filter: /release\.json$/ }, ({ path }) => {
          if (path === root + "apps/paseo-plugin/release.json")
            return { contents: JSON.stringify(release), loader: "json" };
        });
      },
    });
  }
  // Keep the updater in the running, trusted bundle. The helper survives its
  // parent being reloaded and can restore the old files if activation fails.
  const worker = await build({
    absWorkingDir: root,
    entryPoints: ["apps/paseo-plugin/update-worker.ts"],
    plugins,
    format: "cjs",
    bundle: true,
    platform: "node",
    target: "node20",
    write: false,
  });
  const hashes = {};
  for (const runtime of ["client", "server"]) {
    await build({
      absWorkingDir: root,
      plugins,
      entryPoints: [
        `apps/paseo-plugin/index.${runtime}.${runtime === "client" ? "tsx" : "ts"}`,
      ],
      outfile: `${outdir}/${runtime}/plugin.js`,
      bundle: true,
      format: "esm",
      platform: runtime === "client" ? "neutral" : "node",
      target: runtime === "client" ? "es2020" : "node20",
      jsx: "automatic",
      define:
        runtime === "server"
          ? {
              __ROOMS_UPDATE_WORKER__: JSON.stringify(
                worker.outputFiles[0].text,
              ),
            }
          : {},
      external: [
        "@getpaseo/plugin",
        "@getpaseo/plugin/*",
        "zod",
        ...(runtime === "client"
          ? ["react", "react/*", "react-native", "@tanstack/react-query"]
          : []),
      ],
    });
    hashes[runtime] = createHash("sha256")
      .update(await readFile(`${outdir}/${runtime}/plugin.js`))
      .digest("hex");
  }
  await writeFile(
    `${outdir}/server/rooms-install.json`,
    JSON.stringify({ ...release, hashes }),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await buildPlugin();
}
