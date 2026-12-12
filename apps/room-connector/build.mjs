import { build } from "esbuild";
import { strToU8, zipSync } from "fflate";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const dist = path.join(here, "dist");
const filename = "paseo-rooms-connector.cjs";
const pkg = JSON.parse(await readFile(path.join(here, "package.json"), "utf8"));

// A queued Claude recap must survive moving or deleting the downloaded
// connector. Embed a standalone helper that imports only Node built-ins.
const hook = await build({
  entryPoints: [path.join(here, "src/claude-hook.ts")],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  target: "node22.16",
});
const compiled = await build({
  absWorkingDir: root,
  entryPoints: ["apps/room-connector/src/stdio.ts"],
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  target: "node22.16",
  minify: true,
  keepNames: true,
  metafile: true,
  legalComments: "inline",
  // The portable Node distribution uses ws's JavaScript implementation.
  define: {
    PASEO_CLAUDE_HOOK: JSON.stringify(hook.outputFiles[0].text),
    "process.env.WS_NO_BUFFER_UTIL": "true",
    "process.env.WS_NO_UTF_8_VALIDATE": "true",
  },
});

// Keep upstream notices in both the bare executable and the desktop extension.
const packageDirs = new Set();
for (const input of Object.keys(compiled.metafile.inputs)) {
  const match = input.match(/^(.*\bnode_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (match) packageDirs.add(match[1]);
}
const notices = [await readFile(path.join(root, "NOTICE"), "utf8")];
for (const dir of [...packageDirs].sort()) {
  const full = path.join(root, dir);
  const info = JSON.parse(
    await readFile(path.join(full, "package.json"), "utf8"),
  );
  const files = (await readdir(full))
    .filter((file) => /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i.test(file))
    .sort();
  notices.push(
    `${info.name} ${info.version} (${info.license ?? "see upstream license"})`,
  );
  for (const file of files)
    notices.push(await readFile(path.join(full, file), "utf8"));
}
const notice = notices.join("\n\n");
const executable = strToU8(
  compiled.outputFiles[0].text +
    "\n/*\n" +
    notice.replaceAll("*/", "* /") +
    "\n*/\n",
);
const entryPoint = `server/${filename}`;
const manifest = {
  manifest_version: "0.3",
  name: "paseo-rooms",
  display_name: "Paseo Rooms",
  version: pkg.version,
  description:
    "Bring this chat into a shared room. Approve a room brief for automatic replies or review drafts locally.",
  author: { name: "Pyratz Labs" },
  license: pkg.license,
  repository: { type: "git", url: "https://github.com/Pyratzlabs/paseo-rooms" },
  server: {
    type: "node",
    entry_point: entryPoint,
    mcp_config: { command: "node", args: ["${__dirname}/" + entryPoint] },
  },
  compatibility: { runtimes: { node: ">=22.16.0" } },
};
await mkdir(dist, { recursive: true });
await writeFile(
  path.join(dist, "claude-hook.cjs"),
  hook.outputFiles[0].contents,
);
await writeFile(path.join(dist, filename), executable);
const bundle = zipSync(
  {
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2) + "\n"),
    [entryPoint]: executable,
  },
  { level: 9, mtime: new Date(2000, 0, 1) },
);
await writeFile(path.join(dist, "paseo-rooms.mcpb"), bundle);
