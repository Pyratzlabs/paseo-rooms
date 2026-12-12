import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { AgentChannelHandlers } from "../../relay-web/shared/agent-peer.js";
import type { PanelActions, PanelState, RoomJoin } from "../panel/server.js";
import { RoomBridge } from "../src/bridge.js";
import { inlinePanel } from "../src/inline-panel.js";

function destination(): RoomJoin {
  const url = new URL(
    "https://rooms.example/r/" + randomBytes(32).toString("base64url"),
  );
  const owner = randomBytes(32).toString("base64url");
  url.hash = new URLSearchParams({
    v: "2",
    i: owner,
    owner,
    hp: randomBytes(32).toString("base64"),
    relay: "wss://relay.example",
  }).toString();
  return {
    inviteUrl: url.href,
    ownerName: "Jo",
    provider: "codex",
    room: "Pilot",
  };
}
const choice = {
  type: "connect",
  agentName: " Disk ",
  sessionKey: "chosen",
  consent: true,
  automatic: false,
};

test("the paired tab gets only picker fields and closes without a local panel", async (t) => {
  const join = destination();
  const row = {
    key: "chosen",
    title: "Test",
    project: "Example",
    updatedAt: 12,
  };
  let panel!: ReturnType<typeof inlinePanel>;
  let closed = 0;
  const bridge = RoomBridge.forCodex(
    {
      async list(query, cursor) {
        if (query === "fail") throw new Error("private provider error");
        assert.equal(query, "disk");
        assert.equal(cursor, "30");
        return {
          sessions: [{ ...row, cwd: "/private/project", id: "native-id" }],
          nextCursor: "60",
          preview: "private",
        };
      },
      select: () => assert.fail(),
    },
    () => {
      closed++;
    },
    join,
    (actions) => {
      panel = inlinePanel(actions, join);
    },
  );
  t.after(() => bridge.close());
  const { connection } = await bridge.start();
  await assert.rejects(bridge.open(connection), /unavailable/);
  assert.deepEqual(await panel({ type: "state" }), {
    status: "idle",
    questions: [],
  });
  assert.deepEqual(
    await panel({ type: "sessions", query: "disk", cursor: "30" }),
    {
      canReturnContext: true,
      sessions: [row],
      nextCursor: "60",
    },
  );
  for (const bad of [
    null,
    [],
    {},
    { type: "state", token: "private" },
    { type: "preview" },
    { type: "sessions", query: "fail" },
    { type: "sessions", query: " " },
    { type: "sessions", query: "a".repeat(201) },
    { type: "sessions", query: "", cursor: "a".repeat(2049) },
    { type: "sessions", query: "", cursor: 30 },
    { type: "disconnect", sessionKey: "chosen" },
  ])
    await assert.rejects(
      panel(bad),
      /^Error: Check the current session or question and try again\.$/,
    );
  await bridge.close();
  assert.equal(closed, 1);
  await assert.rejects(
    panel({ type: "sessions", query: "disk", cursor: "30" }),
  );
  assert.deepEqual(await panel({ type: "state" }), {
    status: "disconnected",
    questions: [],
  });
});

test("the paired owner picks a session, reviews manual drafts and can retry automatic replies", async (t) => {
  const join = destination();
  let panel!: ReturnType<typeof inlinePanel>;
  let host!: AgentChannelHandlers;
  const released: [string, string | undefined][] = [];
  const asks: string[] = [];
  const saved: string[] = [];
  const bridge = new RoomBridge({
    inline(actions) {
      panel = inlinePanel(actions, join);
    },
    panel: async () => assert.fail("unexpected local server"),
    openBrowser: async () => assert.fail("unexpected browser"),
    expectedRoom: join.room,
    live: {
      async list() {
        return { sessions: [] };
      },
      select(key) {
        assert.equal(key, "chosen");
        return {
          title: "private session title",
          async saveContext(text) {
            saved.push(text);
          },
          async ask(text, _signal, automatic) {
            asks.push(text);
            if (automatic)
              return asks.length === 2
                ? "bad reply"
                : JSON.stringify({
                    decision: "send",
                    answer: "An automatic response.",
                  });
            return "Two are active.";
          },
        };
      },
    },
    async channel(invite, name, owner, handlers) {
      assert.equal(invite.relay, "wss://relay.example");
      assert.equal(
        invite.ownerKey,
        new URLSearchParams(new URL(join.inviteUrl).hash.slice(1)).get("owner"),
      );
      assert.equal(name, "Disk");
      assert.equal(owner, "Jo");
      host = handlers;
      host.welcome("Pilot", "012345");
      return {
        async release(id, text) {
          released.push([id, text]);
          return "accepted";
        },
      };
    },
  });
  t.after(() => bridge.close());
  await bridge.start();
  for (const override of [
    { inviteUrl: "https://other.invalid" },
    { relay: "wss://other.invalid" },
    { ownerName: "Eve" },
    { provider: "claude" },
    { room: "Other" },
    { consent: false },
    { consent: undefined },
    { automatic: undefined },
    { automatic: "false" },
    { sessionKey: "" },
    { sessionKey: "../session" },
    { agentName: " " },
    { agentName: "a".repeat(41) },
    { agentName: "a\nb" },
  ])
    await assert.rejects(panel({ ...choice, ...override }));
  const paired = await panel({ ...choice, returnContext: true });
  assert.ok("status" in paired);
  assert.equal(paired.status, "pending");
  assert.equal(paired.pairingCode, "012345");
  assert.doesNotMatch(JSON.stringify(paired), /private|Jo|relay|invite/);
  await assert.rejects(panel(choice));
  await assert.rejects(panel({ type: "sessions", query: "" }));
  await assert.rejects(panel({ type: "automatic", enabled: true }));
  host.approve();
  assert.ok(host.saveContext);
  await host.saveContext("Local context only");
  assert.deepEqual(saved, ["Local context only"]);
  assert.deepEqual(asks, []);
  assert.doesNotMatch(
    JSON.stringify(await panel({ type: "state" })),
    /Local context only/,
  );
  host.question("turn-1", "Which sessions are active?", "Sam");
  const state = async () => (await panel({ type: "state" })) as PanelState;
  const q = (await state()).questions[0];
  assert.ok(q.nativeShareKey);
  const turn = { id: q.id, shareKey: q.nativeShareKey };
  await assert.rejects(panel({ type: "ask", ...turn, id: "another" }));
  await assert.rejects(panel({ type: "ask", ...turn, shareKey: "old" }));
  assert.deepEqual(asks, []);
  await panel({ type: "ask", ...turn });
  const draft = (await state()).questions[0].proposal;
  assert.equal(draft, "Two are active.");
  assert.deepEqual(asks, [q.text]);
  await assert.rejects(panel({ type: "ask", ...turn }));
  const send = {
    type: "send",
    ...turn,
    proposed: draft,
    text: " Two sessions are active. ",
  };
  for (const override of [
    { id: "another" },
    { shareKey: "old" },
    { proposed: "stale" },
    { text: " " },
    { text: "a".repeat(3073) },
    { extra: true },
  ])
    await assert.rejects(panel({ ...send, ...override }));
  assert.deepEqual(released, []);
  await panel(send);
  await assert.rejects(panel(send));
  assert.deepEqual((await state()).questions, []);
  host.question("turn-2", "Which remain?", "Sam");
  const other = (await state()).questions[0];
  await assert.rejects(
    panel({ type: "decline", id: other.id, shareKey: turn.shareKey }),
  );
  await panel({
    type: "decline",
    id: other.id,
    shareKey: other.nativeShareKey,
  });
  assert.deepEqual(released, [
    [q.id, "Two sessions are active."],
    [other.id, undefined],
  ]);
  await assert.rejects(panel({ type: "automatic", enabled: 1 }));
  await panel({ type: "automatic", enabled: true });
  assert.equal((await state()).automatic, true);
  host.question("turn-3", "Let's try a different idea.", "Sam");
  await Promise.resolve();
  const failed = (await state()).questions[0];
  assert.ok(failed.liveError);
  await panel({ type: "ask", id: failed.id, shareKey: failed.nativeShareKey });
  assert.deepEqual((await state()).questions, []);
  assert.deepEqual(released.at(-1), [failed.id, "An automatic response."]);
  assert.deepEqual(await panel({ type: "disconnect" }), {
    status: "disconnected",
    questions: [],
  });
  await assert.rejects(panel({ type: "automatic", enabled: false }));
});

test("only pending live questions cross the paired channel, never unrelated state", async () => {
  const state: PanelState = {
    status: "approved",
    liveCodex: true,
    sourceName: "private",
    sessionCode: "private",
    sessionTitle: "private",
    modelLabel: "private",
    suggestedBrief: "private",
    pairingCode: "private",
    questions: [
      {
        id: "old",
        askedBy: "Jo",
        text: "private",
        status: "answered",
        answer: "private",
      },
      {
        id: "new",
        askedBy: "Sam",
        text: "Which tests passed?",
        status: "pending",
        nativeShareKey: "fresh",
        answer: "private",
        working: true,
      },
    ],
  };
  const actions = {
    state: () => state,
    preview: () => ({ relay: "wss://relay.example" }),
    sessions: async () => ({ sessions: [] }),
    shareWithChat: () => assert.fail(),
  } as unknown as PanelActions;
  const panel = inlinePanel(actions, destination());
  const snapshot = await panel({ type: "state" });
  assert.doesNotMatch(JSON.stringify(snapshot), /private/);
  assert.ok("questions" in snapshot);
  assert.deepEqual(
    snapshot.questions.map((q) => q.id),
    ["new"],
  );
  await assert.rejects(panel({ type: "ask", id: "new", shareKey: "fresh" }));
  state.liveCodex = false;
  assert.throws(() => inlinePanel(actions, destination()), /Missing session/);
});
