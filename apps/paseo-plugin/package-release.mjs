import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { buildPlugin } from "./build.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const git = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const output = process.argv[2];
if (!output)
  throw new Error("Specify an output path for paseo-rooms-plugin.json");
if (git("status", "--porcelain"))
  throw new Error("Package a clean, verified checkout.");
const commit = git("rev-parse", "HEAD");
await buildPlugin();
const read = (file) => readFile(root + file, "utf8");
const { version, paseo } = JSON.parse(await read("server/rooms-install.json"));
const manifest = JSON.parse(await read("paseo-plugin.json"));
if (manifest.id !== "paseo-rooms" || manifest.requirements.paseo !== paseo)
  throw new Error("Release and plugin compatibility must match.");
const payload = {
  id: manifest.id,
  version,
  paseo,
  commit,
  client: await read("client/plugin.js"),
  server: await read("server/plugin.js"),
};
if (git("status", "--porcelain") || git("rev-parse", "HEAD") !== commit)
  throw new Error("The checkout changed during packaging.");
await writeFile(output, JSON.stringify(payload));
console.log(
  `Publish rooms-v${version} targeting ${commit} with asset paseo-rooms-plugin.json`,
);
