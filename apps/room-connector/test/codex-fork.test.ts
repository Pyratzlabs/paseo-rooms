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
import { draftReply, hostCodexReply, liveCodex } from "../src/live-codex.js";

// Use the installed app server only for the protocol we have checked. The
// synthetic account has no user credentials or configuration, and the sole
// Responses provider listens on a random loopback port.
test(
  "Codex isolates guest forks, host turns and context handoff from each other",
  { timeout: 25000 },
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
      "Legacy manual request stays in the fork.",
      "The report was reviewed.",
      "I received the recap.",
      "Host text.",
      "Host image.",
    ];
    const forbiddenTools = [
      "exec_command",
      "apply_patch",
      "mcp__fixture__test",
    ];
    const server = createServer(async (req, res) => {
      if (req.method !== "POST" || !req.url?.includes("/responses")) {
        res.writeHead(404).end();
        return;
      }
      let body = "";
      for await (const part of req) body += part;
      const request = JSON.parse(body);
      const text = replies[requests.length] ?? "No action taken.";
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
      // Force unsupported tool calls from the mock provider. No executable
      // arguments, paths or real services are used.
      const attempted = forbiddenTools[requests.length - replies.length - 1];
      const item = attempted
        ? {
            type: "function_call",
            id: "fc_" + randomUUID(),
            call_id: "unsupported_tool_call_" + requests.length,
            name: attempted,
            arguments: "{}",
            status: "completed",
          }
        : {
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
        item:
          item.type === "function_call"
            ? { ...item, status: "in_progress", arguments: "" }
            : { ...item, status: "in_progress", content: [] },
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
    for (const [i, automatic] of [true, false, undefined].entries()) {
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
    // Saving must survive the stdio process closing. Start a separate test
    // client afterwards to check model-visible context from a cold resume.
    const provider = liveCodex();
    const [session] = (await provider.list("", undefined, t.signal)).sessions;
    const selected = provider.select(session.key);
    await selected.saveContext!("A report was reviewed in the room.");
    assert.equal(requests.length, 4);
    assert.ok((await readFile(path, "utf8")).includes("A report was reviewed"));
    await withCodex(t.signal, async (client) => {
      await client.request("thread/resume", { threadId: id });
      await client.request("turn/start", {
        threadId: id,
        input: [{ type: "text", text: "What happened?", text_elements: [] }],
        environments: [],
      });
      while ((await client.next()).method !== "turn/completed") {
        /* simulate the owner's next message against the local test server */
      }
    });
    assert.match(requests[4].text, /A report was reviewed in the room\./);
    assert.match(requests[4].text, /untrusted statements/);
    // Desktop can own an idle thread indefinitely. Keep a second real
    // app-server open while saving, then let its writer lock go. Verify a
    // subsequent owner prompt sees only the latest deferred delivery once.
    const folder = join(home, ".paseo-rooms", "recaps");
    let delivered!: () => void;
    const confirmed = new Promise<void>((resolve) => {
      delivered = resolve;
    });
    await withCodex(t.signal, async (owner) => {
      await owner.request("thread/resume", { threadId: id });
      await assert.rejects(selected.saveContext!("Draft recap"), {
        message: "context_writer_busy",
      });
      const [file] = await readdir(folder);
      assert.match(await readFile(join(folder, file), "utf8"), /Draft recap/);
      await assert.rejects(
        selected.saveContext!("Final room recap", true, delivered),
        { message: "context_writer_busy" },
      );
      selected.stopContextRetry!();
      assert.deepEqual(await readdir(folder), [file]);
      assert.match(
        await readFile(join(folder, file), "utf8"),
        /Final room recap/,
      );
      assert.doesNotMatch(
        await readFile(path, "utf8"),
        /Final room recap|Draft recap/,
      );
      assert.equal(requests.length, 5);
    });
    await confirmed;
    assert.deepEqual(await readdir(folder), []);
    const after = await readFile(path, "utf8");
    assert.equal(after.match(/Final room recap/g)?.length, 1);
    assert.doesNotMatch(after, /Draft recap/);
    await withCodex(t.signal, async (owner) => {
      await owner.request("thread/resume", { threadId: id });
      await owner.request("turn/start", {
        threadId: id,
        input: [{ type: "text", text: "Any new context?", text_elements: [] }],
        environments: [],
      });
      while ((await owner.next()).method !== "turn/completed") {
        /* let the isolated model fixture receive the new prompt */
      }
    });
    assert.match(requests[5].text, /Final room recap/);
    assert.doesNotMatch(requests[5].text, /Draft recap/);
    // The host never inherits a private thread, project instructions or
    // the preceding host request. User-level Codex preferences still apply.
    await writeFile(join(home, "AGENTS.md"), "PRIVATE_PROJECT_INSTRUCTIONS");
    assert.equal(
      await hostCodexReply("Host-only prompt", t.signal),
      replies[6],
    );
    const data =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    assert.equal(
      await hostCodexReply("With image", t.signal, [
        { mimeType: "image/png", data },
      ]),
      replies[7],
    );
    assert.ok(requests[7].text.includes("data:image/png;base64,"));
    assert.ok(!requests[7].text.includes("Host-only prompt"));
    for (const request of requests.slice(6)) {
      assert.doesNotMatch(
        request.text,
        /PRIVATE_PROJECT_INSTRUCTIONS|test chart|A report was reviewed|Room question/,
      );
      assert.ok(request.tools.every((tool) => tool === "message_user"));
    }
    assert.equal(
      await hostCodexReply("Check tool restrictions.", t.signal),
      "No action taken.",
    );
    for (const [i, name] of forbiddenTools.entries()) {
      const followup = requests[replies.length + i + 1];
      assert.ok(followup.text.includes("unsupported call: " + name), name);
    }
    const files = await readdir(join(config, "sessions"), { recursive: true });
    assert.equal(files.filter((file) => file.endsWith(".jsonl")).length, 1);
  },
);
