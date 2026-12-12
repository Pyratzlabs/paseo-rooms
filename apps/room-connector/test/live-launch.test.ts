import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test(
  "standalone --codex keeps session search local, authenticated and limited to picker data",
  { skip: !["darwin", "linux"].includes(process.platform), timeout: 10000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "Room session test "));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const launcher = process.platform === "darwin" ? "open" : "xdg-open";
    await writeFile(
      join(dir, launcher),
      '#!/bin/sh\nprintf "%s" "$1" > "$HOME/panel.url"\n',
      { mode: 0o700 },
    );
    await writeFile(
      join(dir, "codex"),
      '#!/bin/sh\nexec "$NODE" "$HOME/mock.cjs" "$@"\n',
      { mode: 0o700 },
    );
    const thread = {
      id: "12345678-9abc-4def-8abc-123456789012",
      name: "Storage review",
      cwd: "/private/home/example",
      updatedAt: 123,
      status: { type: "idle" },
      preview: "Private summary",
      turns: [{ text: "Private message" }],
    };
    await writeFile(
      join(dir, "mock.cjs"),
      `if (process.argv[2] !== "app-server" || !process.argv.includes("--stdio")) process.exit(1);
       require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
         const {method, id, params} = JSON.parse(line);
         if (method === "initialized") return;
         if (method === "initialize") return console.log(JSON.stringify({id, result:{}}));
         if (method !== "thread/list" || params.searchTerm !== "Storage" || !params.currentAccountOnly) process.exit(1);
         console.log(JSON.stringify({id, result: {data: [${JSON.stringify(thread)}]}}));
       });`,
    );

    const bundle = fileURLToPath(
      new URL("../dist/paseo-rooms-connector.cjs", import.meta.url),
    );
    // No inherited PATH, user settings or real browser / Codex executables.
    const child = spawn(process.execPath, [bundle, "--codex"], {
      cwd: dir,
      env: { PATH: dir, HOME: dir, CODEX_HOME: dir, NODE: process.execPath },
      stdio: ["ignore", "pipe", "pipe"],
    });
    t.after(() => {
      child.kill("SIGKILL");
    });
    let logs = "";
    child.stdout.on("data", (chunk) => {
      logs += chunk;
    });
    child.stderr.on("data", (chunk) => {
      logs += chunk;
    });
    await once(child.stderr, "data", { signal: t.signal });
    const url = new URL(await readFile(join(dir, "panel.url"), "utf8"));
    assert.equal(url.hostname, "127.0.0.1");
    const token = url.hash.slice(1);
    assert.ok(token);
    const search = (authenticated: boolean) =>
      fetch(url.origin + "/api/sessions", {
        method: "POST",
        headers: {
          origin: url.origin,
          "content-type": "application/json",
          ...(authenticated ? { authorization: "Bearer " + token } : {}),
        },
        body: JSON.stringify({ query: "Storage" }),
        signal: t.signal,
      });
    assert.equal((await search(false)).status, 403);
    const response = await search(true);
    assert.equal(response.status, 200);
    const page = await response.json();
    const key = page.sessions[0].key;
    assert.ok(typeof key === "string" && key && key !== thread.id);
    assert.deepEqual(page, {
      sessions: [
        { key, title: thread.name, project: "example", updatedAt: 123 },
      ],
    });

    const closed = once(child, "close", { signal: t.signal });
    child.kill("SIGTERM");
    assert.deepEqual(await closed, [0, null]);
    await assert.rejects(search(true));
    for (const secret of [
      token,
      thread.id,
      thread.cwd,
      thread.preview,
      thread.turns[0].text,
    ])
      assert.ok(!logs.includes(secret));
  },
);
