import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { withCodex } from "../src/codex-rpc.js";
import { draftReply } from "../src/live-codex.js";

// Use the installed app server only for the protocol we have checked. The
// synthetic account has no user credentials or configuration, and the sole
// Responses provider listens on a random loopback port.
test(
  "Codex keeps both automatic and reviewed replies in separate ephemeral forks",
  { timeout: 15000 },
  async (t) => {
    const home = await realpath(
      await mkdtemp(join(tmpdir(), "room-codex-fork-")),
    );
    const config = join(home, "codex");
    const env = process.env;
    const originalHome = env.HOME;
    t.after(async () => {
      if (originalHome === undefined) delete env.HOME;
      else env.HOME = originalHome;
      process.env = env;
      await rm(home, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 25,
      });
    });
    await mkdir(config);
    env.HOME = home;
    process.env = {
      HOME: home,
      CODEX_HOME: config,
      TMPDIR: home,
      PATH: env.PATH,
    };
    const version = spawnSync("codex", ["--version"], {
      cwd: home,
      encoding: "utf8",
      timeout: 2500,
    });
    if (version.stdout?.trim() !== "codex-cli 0.177.3" || homedir() !== home) {
      t.skip("Requires the verified Codex 0.177.3 CLI and an isolated home.");
      return;
    }
    const requests: { text: string; tools: string[] }[] = [];
    const replies = [
      "Test chart project is blue.",
      '{"decision":"send","answer":"Blue."}',
      "Blue.",
    ];
    const server = createServer(async (req, res) => {
      if (req.method !== "POST" || !req.url?.includes("/responses")) {
        res.writeHead(404).end();
        return;
      }
      let body = "";
      for await (const part of req) body += part;
      const request = JSON.parse(body);
      const text = replies[requests.length];
      requests.push({
        text: JSON.stringify(request.input),
        tools: request.tools.map(
          (tool: { name?: string; type: string }) => tool.name ?? tool.type,
        ),
      });
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) =>
        res.write(
          "event: " +
            type +
            "\ndata: " +
            JSON.stringify({ type, ...data }) +
            "\n\n",
        );
      const id = "resp_" + randomUUID();
      const item = {
        type: "message",
        id: "msg_" + randomUUID(),
        role: "assistant",
        phase: "final_answer",
        status: "completed",
        content: [{ type: "output_text", text }],
      };
      send("response.created", { response: { id, status: "in_progress" } });
      send("response.output_item.added", {
        output_index: 0,
        item: { ...item, status: "in_progress", content: [] },
      });
      send("response.output_item.done", { output_index: 0, item });
      send("response.completed", {
        response: {
          id,
          status: "completed",
          output: [item],
          usage: { input_tokens: 10, output_tokens: 9, total_tokens: 19 },
        },
      });
      res.end();
    });
    t.after(() => {
      server.close();
      server.closeAllConnections();
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    await writeFile(
      join(config, "config.toml"),
      `model_provider="room_test"
model="gpt-5.4"
approval_policy="never"
sandbox_mode="read-only"
[model_providers.room_test]
name="Test"
base_url="http://127.0.0.1:${addr.port}/v1"
wire_api="responses"
supports_websockets=false
[analytics]
enabled=false
[feedback]
enabled=false`,
    );
    const { id, path } = await withCodex(t.signal, async (client) => {
      const { thread } = (await client.request("thread/start", {
        ephemeral: false,
        cwd: home,
        sandbox: "read-only",
        approvalPolicy: "never",
      })) as { thread: { id: string; path: string } };
      await client.request("turn/start", {
        threadId: thread.id,
        input: [
          {
            type: "text",
            text: "What color is the test chart?",
            text_elements: [],
          },
        ],
        environments: [],
      });
      while ((await client.next()).method !== "turn/completed") {
        /* wait for the synthesized history */
      }
      return thread;
    });
    assert.ok(path.startsWith(config + "/"));
    const original = await readFile(path, "utf8");
    for (const [i, automatic] of [true, false].entries()) {
      const output = await withCodex(t.signal, (client) =>
        draftReply(
          client,
          id,
          "Room question " + (i + 1) + " what color?",
          automatic,
        ),
      );
      assert.equal(output, replies[i + 1]);
      const request = requests[i + 1];
      assert.ok(request.text.includes(replies[0]));
      assert.ok(request.text.includes("Room question " + (i + 1)));
      if (i === 1) assert.ok(!request.text.includes("Room question 1"));
      assert.ok(request.tools.every((tool) => tool === "message_user"));
    }
    assert.equal(await readFile(path, "utf8"), original);
    const files = await readdir(join(config, "sessions"), { recursive: true });
    assert.equal(files.filter((file) => file.endsWith(".jsonl")).length, 1);
  },
);
