import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { PanelActions } from "../panel/server.js";
import type { AgentChannelHandlers } from "../../relay-web/src/agent-channel.js";
import { RoomBridge } from "../src/bridge.js";
import { createRoomMcp } from "../src/mcp.js";

const invite = () => {
  const url = new URL(
    "https://rooms.example/r/" + randomBytes(32).toString("base64url"),
  );
  url.hash = new URLSearchParams({
    v: "2",
    i: randomBytes(32).toString("base64url"),
    hp: randomBytes(32).toString("base64"),
    relay: "wss://relay.example",
  }).toString();
  return url.href;
};
function fixture() {
  let actions!: PanelActions,
    host!: AgentChannelHandlers,
    aborted = false,
    panelsClosed = 0;
  let outcome: Promise<"accepted" | "unconfirmed" | "rejected"> =
    Promise.resolve("accepted");
  const browserUrls: string[] = [];
  const released: Array<{ id: string; text?: string }> = [];
  const bridge = new RoomBridge({
    async panel(nextActions) {
      actions = nextActions;
      return {
        url: "http://127.0.0.1:12345/#panel-secret",
        async close() {
          panelsClosed++;
        },
      };
    },
    async openBrowser(url) {
      browserUrls.push(url);
    },
    async channel(_invite, name, owner, handlers, signal) {
      assert.equal(name, "Billing");
      assert.equal(owner, "Client");
      host = handlers;
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
          handlers.disconnect();
        },
        { once: true },
      );
      host.welcome("Launch room", "283719");
      return {
        async release(id, text) {
          released.push({ id, text });
          return outcome;
        },
      };
    },
  });
  return {
    bridge,
    browserUrls,
    released,
    get actions() {
      return actions;
    },
    get host() {
      return host;
    },
    get aborted() {
      return aborted;
    },
    get closed() {
      return panelsClosed;
    },
    setOutcome(value: typeof outcome) {
      outcome = value;
    },
    async connect() {
      const inviteUrl = invite(),
        { relay } = actions.preview(inviteUrl);
      await actions.connect({
        inviteUrl,
        relay,
        agentName: "Billing",
        ownerName: "Client",
      });
      host.approve();
    },
  };
}

test("a native chat receives addressed questions and only the owner can release a reviewed answer", async (t) => {
  const f = fixture();
  const server = createRoomMcp(f.bridge);
  const client = new Client({ name: "synthetic-native-chat", version: "1" });
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(ours), client.connect(theirs)]);
  t.after(async () => {
    await f.bridge.close();
    await client.close();
    await server.close();
  });
  const registered = (await client.listTools()).tools
    .map((tool) => tool.name)
    .sort();
  assert.deepEqual(registered, [
    "get_room_question",
    "leave_room",
    "open_room_controls",
    "propose_room_reply",
    "room_connection_status",
    "start_room_connection",
  ]);
  async function call(name: string, args: Record<string, unknown> = {}) {
    const reply = await client.callTool({ name, arguments: args });
    const content = reply.content as { type: string; text: string }[];
    if (reply.isError) throw new Error(content[0].text);
    return JSON.parse(content[0].text);
  }
  const { connection, sessionCode } = await call("start_room_connection");
  assert.match(connection, /^[\w-]{43}$/);
  assert.match(sessionCode, /^\d{6}$/);
  assert.deepEqual(f.browserUrls, ["http://127.0.0.1:12345/#panel-secret"]);
  assert.equal(f.actions.state().sessionCode, sessionCode);
  await assert.rejects(
    call("start_room_connection"),
    /already has an active chat/,
  );
  const other = randomBytes(32).toString("base64url");
  for (const name of [
    "room_connection_status",
    "get_room_question",
    "open_room_controls",
    "leave_room",
  ]) {
    await assert.rejects(
      call(name, { connection: other }),
      /Unknown room connection/,
    );
  }
  await f.connect();
  const pending = call("get_room_question", { connection, waitSeconds: 3 });
  f.host.question("q1", "How are credits applied?", "Host");
  const question = await pending;
  assert.deepEqual(question.untrustedRoomQuestion, {
    id: "q1",
    text: "How are credits applied?",
    askedBy: "Host",
  });
  assert.ok(!JSON.stringify(question).includes("panel-secret"));
  assert.deepEqual(
    await call("propose_room_reply", {
      connection,
      questionId: "q1",
      text: "Credits renew monthly.",
    }),
    { status: "awaiting_owner_review" },
  );
  assert.deepEqual(f.released, []);
  assert.equal(
    f.actions.state().questions[0].proposal,
    "Credits renew monthly.",
  );
  await assert.rejects(
    f.actions.release("q1", "changed", "different original"),
    /changed/,
  );
  await f.actions.release(
    "q1",
    "Credits renew at the start of the month.",
    "Credits renew monthly.",
  );
  assert.deepEqual(f.released, [
    { id: "q1", text: "Credits renew at the start of the month." },
  ]);
  assert.equal(
    (await call("room_connection_status", { connection })).turns[0].status,
    "answered",
  );
  await assert.rejects(
    f.actions.release("q1", "duplicate", "Credits renew monthly."),
    /unavailable/,
  );
  const reopen = await call("open_room_controls", { connection });
  assert.ok(!JSON.stringify(reopen).includes("http"));
  await call("leave_room", { connection });
  assert.equal(f.closed, 1);
  assert.equal(f.aborted, true);
  const next = await call("start_room_connection");
  assert.notEqual(next.connection, connection);
  await assert.rejects(
    call("get_room_question", { connection }),
    /Unknown room connection/,
  );
});

test("cancel, disconnect and ambiguous delivery cannot send a draft again", async (t) => {
  const f = fixture();
  t.after(() => f.bridge.close());
  const { connection } = await f.bridge.start();
  await f.connect();
  f.host.question("a", "First?", "Guest");
  await assert.rejects(
    async () => f.bridge.propose(connection, "a", "unseen"),
    /unavailable/,
  );
  await f.bridge.question(connection, 0, new AbortController().signal);
  await assert.rejects(
    async () => f.bridge.propose(connection, "a", connection),
    /credential/,
  );
  f.bridge.propose(connection, "a", "draft");
  f.host.cancel("a");
  await assert.rejects(f.actions.release("a", "draft", "draft"), /unavailable/);
  assert.equal(f.actions.state().questions[0].proposal, undefined);
  const ac = new AbortController();
  const poll = f.bridge.question(connection, 2, ac.signal);
  ac.abort();
  await assert.rejects(poll, /cancelled/);
  f.host.question("b", "Second?", "Guest");
  await f.bridge.question(connection, 0, new AbortController().signal);
  f.bridge.propose(connection, "b", "sensitive draft");
  let settle!: (v: "unconfirmed") => void;
  f.setOutcome(
    new Promise((resolve) => {
      settle = resolve;
    }),
  );
  const release = f.actions.release("b", "approved final", "sensitive draft");
  await f.actions.disconnect();
  settle("unconfirmed");
  await release;
  assert.equal(f.actions.state().questions.at(-1)?.status, "unconfirmed");
  await assert.rejects(
    f.actions.release("b", "approved final", "sensitive draft"),
    /unavailable/,
  );
  assert.deepEqual(f.released, [{ id: "b", text: "approved final" }]);
});

test("one request reserves the binding before its asynchronous browser launch", async (t) => {
  const f = fixture();
  t.after(() => f.bridge.close());
  const first = f.bridge.start();
  await assert.rejects(f.bridge.start(), /already has an active chat/);
  const { connection } = await first;
  assert.equal(f.browserUrls.length, 1);
  const inviteUrl = invite();
  await assert.rejects(
    f.actions.connect({
      inviteUrl,
      relay: "wss://different.example",
      agentName: "a",
      ownerName: "b",
    }),
    /relay/,
  );
  assert.equal(f.bridge.status(connection).status, "idle");
});

test("owner disconnect ends access to unread questions and prevents reopening stale controls", async (t) => {
  const f = fixture();
  t.after(() => f.bridge.close());
  const first = await f.bridge.start();
  await f.connect();
  const oldPanel = f.actions,
    oldHost = f.host;
  oldHost.question("unread", "Private addressed question", "Host");
  await oldPanel.disconnect();
  oldHost.question("late", "Late question", "Host");
  assert.deepEqual(
    await f.bridge.question(first.connection, 0, new AbortController().signal),
    { status: "disconnected", question: null },
  );
  await assert.rejects(f.bridge.open(first.connection), /unavailable/);
  const next = await f.bridge.start();
  const inviteUrl = invite(),
    { relay } = oldPanel.preview(inviteUrl);
  await assert.rejects(
    oldPanel.connect({
      inviteUrl,
      relay,
      agentName: "Billing",
      ownerName: "Client",
    }),
    /before connecting/,
  );
  await assert.rejects(
    f.bridge.open(first.connection),
    /Unknown room connection/,
  );
  assert.equal(f.bridge.status(next.connection).status, "idle");
  assert.equal(f.browserUrls.length, 2);
});

test("long connections retain drafts and unacknowledged sends while recycling settled turns", async (t) => {
  const f = fixture();
  t.after(() => f.bridge.close());
  const { connection } = await f.bridge.start();
  await f.connect();
  const signal = new AbortController().signal;
  async function draft(id: string) {
    f.host.question(id, "Question " + id, "Guest");
    assert.equal(
      (await f.bridge.question(connection, 0, signal)).question?.id,
      id,
    );
    f.bridge.propose(connection, id, "draft-" + id);
  }
  await draft("pending");
  await draft("sending");
  let ack!: (receipt: "accepted") => void;
  f.setOutcome(
    new Promise((resolve) => {
      ack = resolve;
    }),
  );
  const inFlight = f.actions.release("sending", "reviewed", "draft-sending");
  f.setOutcome(Promise.resolve("accepted"));
  for (let i = 0; i < 75; i++) {
    const id = "turn-" + i;
    await draft(id);
    await f.actions.release(id, "Approved", "draft-" + id);
  }
  const state = f.actions.state();
  assert.equal(state.status, "approved");
  assert.equal(state.questions.length, 48);
  assert.deepEqual(
    state.questions.slice(0, 2).map((q) => [q.id, q.status, q.proposal]),
    [
      ["pending", "pending", "draft-pending"],
      ["sending", "sending", "draft-sending"],
    ],
  );
  assert.equal(state.questions[2].id, "turn-29");
  assert.equal(state.questions.at(-1)?.id, "turn-74");
  // A reused host turn id must be retrieved again before this chat can propose.
  f.host.question("turn-0", "Fresh question", "Guest");
  assert.throws(
    () => f.bridge.propose(connection, "turn-0", "Stale draft"),
    /unavailable/,
  );
  await assert.rejects(
    f.actions.release("pending", "approved", "different draft"),
    /draft has changed/,
  );
  ack("accepted");
  await inFlight;
  assert.equal(f.actions.state().questions[1].status, "answered");
});
