import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { strFromU8, unzipSync } from "fflate";

test("both downloads run from an installation path with spaces outside the source checkout", async (t) => {
  const bundle = unzipSync(
    await readFile(new URL("../dist/paseo-rooms.mcpb", import.meta.url)),
  );
  const manifest = JSON.parse(strFromU8(bundle["manifest.json"]));
  assert.equal(manifest.manifest_version, "0.3");
  assert.equal(manifest.server.type, "node");
  assert.equal(manifest.server.mcp_config.command, "node");
  const file = "paseo-rooms-connector.cjs";
  const entry = "server/" + file;
  assert.equal(manifest.server.entry_point, entry);
  assert.deepEqual(manifest.server.mcp_config.args, ["${__dirname}/" + entry]);
  assert.deepEqual(Object.keys(bundle).sort(), ["manifest.json", entry]);
  const executable = await readFile(
    new URL("../dist/" + file, import.meta.url),
  );
  assert.deepEqual(executable, Buffer.from(bundle[entry]));

  const dir = await mkdtemp(path.join(tmpdir(), "Room Connector Test "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, "server"));
  const installed = path.join(dir, entry);
  await writeFile(installed, bundle[entry]);
  const client = new Client({ name: "distribution-test", version: "1.0.0" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [installed],
      cwd: dir,
      env: { NODE_PATH: "" },
    }),
  );
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "get_room_question",
    "leave_room",
    "open_room_controls",
    "propose_room_reply",
    "room_connection_status",
    "start_room_connection",
  ]);
});
