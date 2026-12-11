import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

// The plugin loads its server modules together through CommonJS.
const require = createRequire(import.meta.url);
const { registerRoomAttention } = require("../attention.server.ts");
const {
  requestRoomAttention,
  clearRoomAttention,
} = require("../../relay-web/src/room-attention.ts");

test("the private chat inbox scopes actions and native notifications, then unsubscribes", async (t) => {
  const handlers = new Map(),
    sent = [];
  const stop = registerRoomAttention({
    handle(contract, callback) {
      handlers.set(contract.name, callback);
    },
    notifications: {
      async send(input) {
        sent.push(input);
      },
    },
  });
  t.after(() => {
    stop();
    clearRoomAttention("private-room");
  });
  const controller = new AbortController();
  const views = [];
  handlers.get("room-attention")(
    { agentId: "source-a" },
    {
      signal: controller.signal,
      async push(value) {
        views.push(value.items);
      },
    },
  );
  const q = {
    kind: "question",
    room: "Sensitive room name",
    from: "Private person",
    text: "Confidential question?",
  };
  requestRoomAttention("source-b", "private-room", "b", q, () => {});
  assert.deepEqual(views, [[]]);
  let answer;
  requestRoomAttention("source-a", "private-room", "a", q, async (response) => {
    answer = response.text;
    clearRoomAttention("private-room", "a");
  });
  const item = views.at(-1)[0];
  assert.deepEqual(sent.at(-1).open, { type: "agent", agentId: "source-a" });
  assert.doesNotMatch(
    JSON.stringify(sent),
    /Sensitive|Confidential|Private person/,
  );
  const act = handlers.get("room-attention-action");
  await assert.rejects(
    act({
      agentId: "source-b",
      id: item.id,
      response: { action: "answer", text: "wrong" },
    }),
    /closed/,
  );
  await act({
    agentId: "source-a",
    id: item.id,
    response: { action: "answer", text: "Yes." },
  });
  assert.equal(answer, "Yes.");
  assert.deepEqual(views.at(-1), []);
  await assert.rejects(
    act({
      agentId: "source-a",
      id: item.id,
      response: { action: "answer", text: "again" },
    }),
    /closed/,
  );
  const before = sent.length;
  requestRoomAttention(
    "source-a",
    "private-room",
    "agent-result",
    {
      kind: "result",
      room: "Launch",
      from: "Billing",
      text: "Room-visible answer.",
    },
    () => {},
  );
  assert.equal(views.at(-1)[0].kind, "result");
  assert.equal(sent.length, before);
  await act({
    agentId: "source-a",
    id: views.at(-1)[0].id,
    response: { action: "dismiss" },
  });
  assert.deepEqual(views.at(-1), []);
  controller.abort();
  const count = views.length;
  requestRoomAttention(
    "source-a",
    "private-room",
    "mention",
    { kind: "mention", room: "Launch", from: "A", text: "@Host" },
    () => {},
  );
  assert.equal(views.length, count);
});
