import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { draftReply, liveCodex } from "../src/live-codex.js";
import type { CodexClient } from "../src/codex-rpc.js";

const id: string = randomUUID();
function codex() {
  const thread = {
    id,
    name: "Disk audit",
    cwd: "/private/home/test",
    updatedAt: 123,
    preview: "private",
    status: { type: "idle" },
    canAcceptDirectInput: true,
  };
  const policy = { type: "readOnly", networkAccess: false };
  const calls: string[] = [];
  const prompts: string[] = [];
  const notifications: { method: string; params: unknown }[] = [];
  const own = { threadId: id, turnId: "new" };
  let active: typeof own | undefined;
  const responses: Record<string, unknown> = {
    "thread/list": { data: [thread] },
    "thread/turns/list": { data: [{ id: "old", status: "completed" }] },
    "thread/goal/get": { goal: null },
    "config/read": { config: { mcp_servers: { database: {} } } },
    "thread/resume": {
      thread,
      sandbox: policy,
      approvalPolicy: "never",
      approvalsReviewer: "user",
    },
    "mcpServerStatus/list": { data: [{ runtimeStatus: "disabled" }] },
    "turn/start": { turn: { id: "new", status: "inProgress" } },
  };
  const emit = (method: string, params: object) =>
    notifications.push({ method, params: { threadId: id, ...params } });
  const agent = (phase: string, text: string) =>
    emit("item/completed", {
      ...own,
      item: { type: "agentMessage", phase, text },
    });
  const client: CodexClient = {
    async request(method, params) {
      calls.push(method);
      if (method === "thread/resume")
        assert.deepEqual(params, {
          threadId: id,
          sandbox: "read-only",
          approvalPolicy: "never",
          approvalsReviewer: "user",
          config: {
            "mcp_servers.database.enabled": false,
            "features.goals": false,
          },
          excludeTurns: true,
        });
      if (method === "turn/start") {
        const p = params as {
          threadId: string;
          clientUserMessageId: string;
          input: { type: string; text: string }[];
          environments: unknown[];
          sandboxPolicy: unknown;
        };
        prompts.push(p.input[0].text);
        assert.equal(p.threadId, id);
        assert.deepEqual(p.sandboxPolicy, policy);
        assert.deepEqual(p.environments, []);
        assert.match(p.input[0].text, /What is using disk space/);
        emit("turn/started", { turn: { id: "new", status: "inProgress" } });
        emit("item/completed", {
          ...own,
          item: {
            type: "userMessage",
            clientId: p.clientUserMessageId,
            content: p.input,
          },
        });
        agent("commentary", "private progress");
        agent("final_answer", "Old test environments.");
        emit("turn/completed", { turn: { id: "new", status: "completed" } });
      }
      return responses[method];
    },
    trackTurn(turn) {
      active = turn;
    },
    async next() {
      const n = notifications.shift();
      assert.ok(n);
      return n;
    },
  };
  return {
    client,
    prompts,
    calls,
    responses,
    notifications,
    thread,
    policy,
    get active() {
      return active;
    },
  };
}

test("only the chosen local thread can be resumed and only the completed final answer is returned", async () => {
  const f = codex();
  const live = liveCodex(async (signal, fn) => {
    signal.throwIfAborted();
    return fn(f.client);
  });
  const signal = new AbortController().signal;
  const page = await live.list("Disk", undefined, signal);
  assert.ok(!JSON.stringify(page).includes(id));
  assert.ok(!JSON.stringify(page).includes("private"));
  assert.throws(() => live.select(id));
  const session = live.select(page.sessions[0].key);
  assert.throws(() => live.select(page.sessions[0].key));
  await assert.rejects(live.list("", undefined, signal));
  for (let k = 0; k < 2; k++) {
    assert.equal(
      await session.ask("What is using disk space?", signal, undefined, {
        askedBy: "Jo",
        peers: ["Host agent"],
        context: "Sam: turn " + k,
      }),
      "Old test environments.",
    );
    assert.equal(f.active, undefined);
    const turn = JSON.parse(f.prompts[k].split("\n").at(-1)!);
    assert.deepEqual(turn.peers, ["Host agent"]);
    assert.equal(turn.context, "Sam: turn " + k);
  }
  assert.equal(f.calls.filter((x) => x === "thread/resume").length, 2);
});
test("busy, switched, tool-enabled and unsafe sessions fail before a user turn", async () => {
  for (const failure of [
    "active",
    "account",
    "unsafe",
    "tool",
    "race",
    "goal",
    "unfinished",
  ]) {
    const f = codex();
    if (failure === "active") f.thread.status.type = "active";
    if (failure === "account") f.thread.id = randomUUID();
    if (failure === "unsafe") f.policy.networkAccess = true;
    if (failure === "tool")
      f.responses["mcpServerStatus/list"] = {
        data: [{ runtimeStatus: "connected" }],
      };
    if (failure === "goal")
      f.responses["thread/goal/get"] = { goal: { status: "active" } };
    if (failure === "unfinished")
      f.responses["thread/turns/list"] = {
        data: [{ id: "old", status: "interrupted" }],
      };
    if (failure === "race")
      Object.defineProperty(f.responses, "thread/turns/list", {
        get: () => ({ data: [{ id: randomUUID(), status: "completed" }] }),
      });
    await assert.rejects(draftReply(f.client, id, "What is using disk space?"));
    assert.ok(!f.calls.includes("turn/start"), failure);
  }
});
test("never take over a different turn, send commentary, or return interrupted output", async () => {
  for (const issue of [
    "no start",
    "different input",
    "different turn",
    "missing final",
    "second user",
    "interrupted",
    "tool",
  ]) {
    const f = codex();
    const request = f.client.request;
    f.client.request = async (method, params) => {
      const r = await request(method, params);
      if (method !== "turn/start") return r;
      const n = f.notifications;
      if (issue === "no start") n.shift();
      if (issue === "different input")
        n[1].params = {
          threadId: id,
          turnId: "new",
          item: { type: "userMessage", clientId: "wrong" },
        };
      if (issue === "different turn")
        n[2].params = {
          threadId: id,
          turnId: "unrelated",
          item: { type: "userMessage" },
        };
      if (issue === "missing final") n.splice(3, 1);
      if (issue === "second user") n.splice(3, 0, n[1]);
      if (issue === "interrupted")
        n[4].params = {
          threadId: id,
          turn: { id: "new", status: "interrupted" },
        };
      if (issue === "tool")
        n[2].params = {
          threadId: id,
          turnId: "new",
          item: { type: "mcpToolCall" },
        };
      return r;
    };
    await assert.rejects(draftReply(f.client, id, "What is using disk space?"));
    assert.deepEqual(
      f.active,
      issue === "tool" ? { threadId: id, turnId: "new" } : undefined,
      issue,
    );
  }
});
