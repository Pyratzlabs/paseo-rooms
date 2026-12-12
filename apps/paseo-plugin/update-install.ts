import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import {
  lstat,
  readFile,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import installed from "./release.json";

// Existing 0.20.x installations need the original filename and exact range.
export const assetName =
  installed.paseo === ">=0.20.3 <0.21.0"
    ? "paseo-rooms-plugin.json"
    : "paseo-rooms-plugin-v2.json";
const repo = "Pyratzlabs/paseo-rooms";
const pluginId = "paseo-rooms";
export type Release = {
  version: string;
  commit: string;
  notes: string;
  digest: string;
  size: number;
};
export const sha = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");

export function newerVersion(version: string) {
  if (!/^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/.test(version))
    return false;
  const current = installed.version.split(".").map(Number);
  const parts = version.split(".").map(Number);
  const firstDifference = parts.findIndex((part, i) => part !== current[i]);
  return (
    firstDifference >= 0 && parts[firstDifference] > current[firstDifference]
  );
}

export async function latestRelease(): Promise<Release | undefined> {
  const response = await fetch(
    `https://api.github.com/repos/${repo}/releases/latest`,
    {
      headers: { Accept: "application/vnd.github+json" },
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    },
  );
  if (response.status === 404) return;
  if (!response.ok) throw new Error("Cannot check for updates.");
  const release = await response.json();
  const version = /^rooms-v([0-9.]+)$/.exec(release.tag_name)?.[1];
  if (release.draft || release.prerelease || !version || !newerVersion(version))
    return;
  const asset = release.assets.find(
    (entry: { name: string }) => entry.name === assetName,
  );
  if (
    asset?.state !== "uploaded" ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 32 * 1024 * 1024 ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !/^[a-f0-9]{40}$/.test(release.target_commitish)
  )
    return;
  return {
    version,
    commit: release.target_commitish,
    digest: asset.digest.slice(7),
    size: asset.size,
    notes:
      typeof release.body === "string" ? release.body.trim().slice(0, 800) : "",
  };
}

// Only GitHub's canonical release URL and published SHA-256 are trusted. Never
// accept a download location, file path or release contents over client RPC.
export async function downloadRelease(release: Release) {
  if (!newerVersion(release.version)) throw new Error("Invalid update.");
  const res = await fetch(
    `https://github.com/${repo}/releases/download/rooms-v${release.version}/${assetName}`,
    { signal: AbortSignal.timeout(60_000) },
  );
  if (!res.ok || !res.body || !res.url.startsWith("https://"))
    throw new Error("Download failed.");
  const data = Buffer.alloc(release.size);
  const reader = res.body.getReader();
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (length + value.length > data.length) {
      await reader.cancel();
      throw new Error("Unexpected release size.");
    }
    data.set(value, length);
    length += value.length;
  }
  if (length !== release.size || sha(data) !== release.digest)
    throw new Error("Invalid release digest.");
  return data;
}

const command = promisify(execFile);
const macCli = "/Applications/Paseo.app/Contents/Resources/bin/paseo";
async function localPaseo(...args: string[]) {
  const cli =
    process.env.PASEO_CLI && path.isAbsolute(process.env.PASEO_CLI)
      ? process.env.PASEO_CLI
      : process.platform === "darwin" && existsSync(macCli)
        ? macCli
        : "paseo";
  const home = process.env.PASEO_HOME || path.join(os.homedir(), ".paseo");
  const { stdout } = await command(
    cli,
    ["plugin", ...args, "--home", home, "--json"],
    {
      timeout: args[0] === "update" ? 600_000 : 30_000,
      maxBuffer: 8 * 1024 * 1024,
    },
  );
  return stdout;
}

async function replaceFile(file: string, data: string) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await rename(tmp, file);
  } finally {
    await rm(tmp, { force: true });
  }
}

async function safeFile(file: string) {
  const stat = await lstat(file);
  if (
    !stat.isFile() ||
    (await realpath(file)) !== file ||
    (process.getuid &&
      (stat.uid !== process.getuid() || (stat.mode & 0o022) !== 0))
  )
    throw new Error("Unsafe installation file.");
  return readFile(file, "utf8");
}

// The worker runs from a private temporary directory and stays alive across
// Paseo's reload. It has no room secrets or network endpoints in its arguments.
export async function installRelease(
  release: Release,
  data: Buffer,
  run = localPaseo,
) {
  if (
    sha(data) !== release.digest ||
    !newerVersion(release.version) ||
    !/^[a-f0-9]{40}$/.test(release.commit)
  )
    throw new Error("Release changed.");
  const bundle = JSON.parse(data.toString());
  if (
    bundle.version !== release.version ||
    bundle.commit !== release.commit ||
    bundle.id !== pluginId ||
    bundle.paseo !== installed.paseo ||
    !bundle.client ||
    !bundle.server ||
    typeof bundle.client !== "string" ||
    typeof bundle.server !== "string"
  )
    throw new Error("Incompatible Rooms release.");
  const listing = async () => {
    const rows = JSON.parse(await run("ls", pluginId));
    if (
      rows.length !== 1 ||
      rows[0].id !== pluginId ||
      !rows[0].enabled ||
      rows[0].status !== "running" ||
      rows[0].required
    )
      throw new Error(
        "Paseo Rooms is not running or is required by this host.",
      );
    return rows[0];
  };
  const current = await listing();
  const identity = current.installation.identity;
  if (identity.kind === "git") {
    if (
      !/^https:\/\/github\.com\/pyratzlabs\/paseo-rooms(?:\.git)?\/?$/i.test(
        identity.remote,
      ) ||
      !["", "."].includes(identity.pluginPath) ||
      identity.registry
    )
      throw new Error("This installation is managed by another source.");
    // Managed updates use Paseo's transactional activation and rollback.
    await run("update", pluginId, "--ref", release.commit);
    return;
  }
  if (
    identity.kind !== "directory" ||
    !path.isAbsolute(identity.path) ||
    current.path !== identity.path
  )
    throw new Error("Unknown Rooms installation.");
  const root = await realpath(identity.path);
  const source = (name: string) => path.join(root, name);
  const manifest = JSON.parse(await safeFile(source("paseo-plugin.json")));
  if (
    manifest.id !== pluginId ||
    manifest.requirements.paseo !== installed.paseo
  )
    throw new Error("The Rooms manifest changed.");
  const targets = [
    "client/plugin.js",
    "server/plugin.js",
    "server/rooms-install.json",
  ].map(source);
  const old = await Promise.all(targets.map(safeFile));
  const marker = JSON.parse(old[2]);
  if (
    marker.version !== installed.version ||
    marker.paseo !== installed.paseo ||
    sha(old[0]) !== marker.hashes.client ||
    sha(old[1]) !== marker.hashes.server
  )
    throw new Error("Local changes in generated bundles.");
  const next = [
    bundle.client,
    bundle.server,
    JSON.stringify({
      version: bundle.version,
      paseo: bundle.paseo,
      hashes: { client: sha(bundle.client), server: sha(bundle.server) },
    }),
  ];
  let changed = 0;
  try {
    for (const [i, file] of targets.entries()) {
      if ((await safeFile(file)) !== old[i])
        throw new Error("Files changed while installing.");
      await replaceFile(file, next[i]);
      changed++;
    }
    await run("reload", pluginId);
    const activated = await listing();
    if (activated.path !== current.path)
      throw new Error("Plugin installation changed.");
  } catch (error) {
    for (let i = 0; i < changed; i++) {
      if ((await safeFile(targets[i])) === next[i])
        await replaceFile(targets[i], old[i]);
    }
    if (changed === targets.length) await run("reload", pluginId);
    throw error;
  }
}
