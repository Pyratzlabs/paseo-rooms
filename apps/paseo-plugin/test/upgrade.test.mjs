import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  readFile,
  symlink,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { buildPlugin } from "../build.mjs";

const require = createRequire(import.meta.url);
const {
  assetName,
  sha,
  latestRelease,
  newerVersion,
  downloadRelease,
  installRelease,
} = require("../update-install.ts");
const { registerUpdates } = require("../update.server.ts");
const installed = require("../release.json");
const version = installed.version.replace(/\d+$/, (n) => Number(n) + 1);
const commit = "a".repeat(40);
const payload = {
  id: "paseo-rooms",
  paseo: installed.paseo,
  version,
  commit,
  client: "new client",
  server: "new server",
};
const data = Buffer.from(JSON.stringify(payload));
const release = {
  version,
  commit,
  size: data.length,
  digest: sha(data),
  notes: "Example update",
};

test("only newer, published, digest-pinned official releases are offered", async (t) => {
  for (const other of [
    installed.version,
    "0.0.0",
    "0.1.0-beta",
    "../99.1.2",
    "001.1.2",
  ])
    assert.equal(newerVersion(other), false);
  const metadata = {
    tag_name: "rooms-v" + version,
    target_commitish: commit,
    draft: false,
    prerelease: false,
    body: release.notes,
    assets: [
      {
        name: assetName,
        state: "uploaded",
        size: data.length,
        digest: "sha256:" + release.digest,
        browser_download_url: "https://invalid.example/other",
      },
    ],
  };
  let bytes = data;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (
      url ===
      "https://api.github.com/repos/Pyratzlabs/paseo-rooms/releases/latest"
    )
      return Response.json(metadata);
    assert.equal(
      url,
      `https://github.com/Pyratzlabs/paseo-rooms/releases/download/rooms-v${version}/${assetName}`,
    );
    return Object.defineProperty(new Response(bytes), "url", { value: url });
  });
  assert.deepEqual(await latestRelease(), release);
  assert.deepEqual(await downloadRelease(release), data);
  bytes = Buffer.alloc(data.length);
  await assert.rejects(downloadRelease(release), /digest/);
  bytes = Buffer.alloc(data.length + 1);
  await assert.rejects(downloadRelease(release), /size/);
  metadata.prerelease = true;
  assert.equal(await latestRelease(), undefined);
  metadata.prerelease = false;
  metadata.assets[0].digest = null;
  assert.equal(await latestRelease(), undefined);
});

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rooms-fixture-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = (name) => path.join(dir, name);
  for (const sub of ["client", "server"]) await mkdir(file(sub));
  const marker = {
    ...installed,
    hashes: { client: sha("old client"), server: sha("old server") },
  };
  await writeFile(
    file("paseo-plugin.json"),
    JSON.stringify({
      id: "paseo-rooms",
      requirements: { paseo: installed.paseo },
    }),
  );
  await writeFile(file("client/plugin.js"), "old client");
  await writeFile(file("server/plugin.js"), "old server");
  await writeFile(file("server/rooms-install.json"), JSON.stringify(marker));
  const listing = {
    id: "paseo-rooms",
    enabled: true,
    status: "running",
    path: dir,
    installation: { identity: { kind: "directory", path: dir } },
  };
  const calls = [];
  const run = async (...args) => {
    calls.push(args);
    return JSON.stringify([listing]);
  };
  return {
    file,
    listing,
    calls,
    run,
    read: (name) => readFile(file(name), "utf8"),
  };
}

test("legacy and current update bundles keep the worker and installation marker on the same Paseo range", async (t) => {
  const legacyRange = ">=0.20.3 <0.21.0";
  assert.equal(assetName, "paseo-rooms-plugin-v2.json");
  const { listing, read, run, calls } = await fixture(t);
  for (const legacy of [true, false]) {
    const paseo = legacy ? legacyRange : installed.paseo;
    await buildPlugin(listing.path, { legacy });
    const client = await read("client/plugin.js");
    const server = await read("server/plugin.js");
    const marker = JSON.parse(await read("server/rooms-install.json"));
    assert.deepEqual(marker, {
      version: installed.version,
      paseo,
      hashes: { client: sha(client), server: sha(server) },
    });
    // Both the server and its embedded, independently bundled worker import release.json.
    const ranges = Array.from(
      server.matchAll(/\bpaseo:\s*"([^"]+)"/g),
      (match) => match[1],
    );
    assert.deepEqual(ranges, [paseo, paseo]);
  }

  const wrong = Buffer.from(JSON.stringify({ ...payload, paseo: legacyRange }));
  await assert.rejects(
    installRelease(
      { ...release, digest: sha(wrong), size: wrong.length },
      wrong,
      run,
    ),
    /Incompatible Rooms release/,
  );
  assert.deepEqual(calls, []);
});

test("directory upgrades replace only the known bundles and confirm activation", async (t) => {
  const { run, read, calls } = await fixture(t);
  await installRelease(release, data, run);
  assert.equal(await read("client/plugin.js"), payload.client);
  assert.equal(await read("server/plugin.js"), payload.server);
  assert.equal(
    JSON.parse(await read("server/rooms-install.json")).version,
    version,
  );
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["ls", "reload", "ls"],
  );
});

test("failed activation rolls back both bundles and marker, then reloads", async (t) => {
  const { run, calls, read } = await fixture(t);
  const marker = await read("server/rooms-install.json");
  await assert.rejects(
    installRelease(release, data, async (...args) => {
      const output = await run(...args);
      if (calls.length === 2) throw new Error("Cannot activate");
      return output;
    }),
    /Cannot activate/,
  );
  assert.equal(await read("client/plugin.js"), "old client");
  assert.equal(await read("server/plugin.js"), "old server");
  assert.equal(await read("server/rooms-install.json"), marker);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["ls", "reload", "reload"],
  );
});

test("local edits, links and mismatched distributions fail before reload", async (t) => {
  const { run, file, calls } = await fixture(t);
  await assert.rejects(
    installRelease({ ...release, digest: "x" }, data, run),
    /changed/,
  );
  const wrong = Buffer.from(JSON.stringify({ ...payload, paseo: "*" }));
  await assert.rejects(
    installRelease({ ...release, digest: sha(wrong) }, wrong, run),
    /Incompatible/,
  );
  await writeFile(file("client/plugin.js"), "local changes");
  await assert.rejects(installRelease(release, data, run), /Local changes/);
  await rm(file("client/plugin.js"));
  await symlink(file("server/plugin.js"), file("client/plugin.js"));
  await assert.rejects(installRelease(release, data, run), /Unsafe/);
  assert.deepEqual(
    calls.map((c) => c[0]),
    ["ls", "ls"],
  );
});

test("managed Git updates use only the approved commit from the official repository", async (t) => {
  const { run, calls, listing } = await fixture(t);
  const git = {
    kind: "git",
    remote: "https://github.com/Pyratzlabs/paseo-rooms.git",
    pluginPath: "",
  };
  listing.installation.identity = git;
  await installRelease(release, data, run);
  assert.deepEqual(calls[1], ["update", "paseo-rooms", "--ref", commit]);
  git.remote = "https://github.com/elsewhere/paseo-rooms.git";
  await assert.rejects(installRelease(release, data, run), /another source/);
});

test("defer during live sessions, cancel, and reject swapped releases without sharing credentials", async (t) => {
  let busy = true;
  let activated = 0;
  let current = release;
  const actions = {};
  const updates = registerUpdates(
    {
      handle(contract, cb) {
        actions[contract.name] = cb;
      },
    },
    {
      latest: async () => current,
      busy: async () => busy,
      download: async () => data,
      activate: async () => {
        activated++;
      },
    },
  );
  t.after(() => updates.close());
  const status = actions["room-update-status"];
  const change = (action) =>
    actions["room-update"]({ action, digest: release.digest });
  assert.equal((await status()).active, true);
  await change("upgrade");
  assert.equal((await status()).phase, "waiting");
  assert.equal(await updates.creatingLink(async () => "created"), "created");
  await change("cancel");
  assert.equal(activated, 0);
  busy = false;
  await change("upgrade");
  await setImmediate();
  assert.equal(activated, 1);
  current = { ...release, digest: "b".repeat(64) };
  await change("upgrade");
  await setImmediate();
  assert.equal((await status()).phase, "failed");
  assert.equal(activated, 1);
  await assert.rejects(change("upgrade"), /again/);
});
