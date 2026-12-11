import assert from "node:assert/strict";
import test from "node:test";
import { RoomAttention, type RoomNotice } from "../web/src/room-attention.js";
import { mentionsParticipant } from "../shared/room-mentions.js";
import type { RoomAgentExchange } from "../shared/room-agents.js";

test("mentions address a unique full display name, including spaces, Unicode and punctuation", () => {
  const people = ["Ana", "Ana María", "Vic", "Victor", "A+B"];
  for (const [message, name, expected] of [
    ["@ANA MARI\u0301A, can you check?", "Ana María", true],
    ["@Ana María, ready?", "Ana", false],
    ["@Victor, ready?", "Vic", false],
    ["vic@Vic.com", "Vic", false],
    ["cc @A+B!", "A+B", true],
    ["(@Vic), could you check?", "Vic", true],
  ] as const)
    assert.equal(mentionsParticipant(message, name, people), expected);
  assert.equal(mentionsParticipant("@Vic", "Vic", ["Vic", "vic"]), false);
});

test("notices follow the asking tab's receipt through fast answers and reconnects", () => {
  const notices: RoomNotice[] = [];
  let saved: string[] = [];
  const tracker = new RoomAttention(
    (n) => notices.push(n),
    [],
    (ids) => {
      saved = ids;
    },
  );
  tracker.name = "Vic";
  tracker.participants([{ id: "a", name: "Vic", role: "collaborator" }]);
  const exchange: RoomAgentExchange = {
    id: "x",
    status: "answered",
    ownerName: "Vic",
    askedBy: "Vic",
    agentId: "b",
    agentName: "Billing",
    question: "Discount?",
    answer: "Ten percent.",
  };
  tracker.agents({ agents: [], exchanges: [exchange] }, true);
  assert.equal(notices.length, 0);
  tracker.requested("x");
  assert.equal(notices.length, 1);
  assert.match(notices[0].label, /answered/);
  assert.deepEqual(saved, []);
  tracker.agents({ agents: [], exchanges: [exchange] }, true);
  assert.equal(notices.length, 1);
  const review = {
    ...exchange,
    id: "y",
    askedBy: "Sam",
    question: "@Vic can you confirm?",
    status: "pending" as const,
    answer: undefined,
  };
  tracker.agents({ agents: [], exchanges: [exchange, review] }, true);
  tracker.agents({ agents: [], exchanges: [exchange, review] }, false);
  assert.equal(notices.length, 2);
  assert.equal(notices[1].itemId, "y");
});
test("streamed agent mentions wait for the full name and ignore routine activity", () => {
  const notices: RoomNotice[] = [];
  const tracker = new RoomAttention(
    (n) => notices.push(n),
    [],
    () => {},
  );
  tracker.name = "Vic";
  tracker.participants(
    ["Vic", "Victor"].map((name) => ({ id: name, name, role: "collaborator" })),
  );
  const chunk = (id: string, text: string) =>
    tracker.stream(
      { type: "timeline", item: { type: "assistant_message", text } },
      { kind: "assistant", id, text },
    );
  chunk("a", "@Vic");
  chunk("b", "tor?");
  tracker.stream({ type: "turn_completed" }, null);
  assert.equal(notices.length, 0);
  chunk("c", "@V");
  chunk("d", "ic, ready?");
  tracker.stream({ type: "turn_completed" }, null);
  assert.equal(notices[0]?.itemId, "c");
  tracker.stream({ type: "permission_requested", request: null }, null);
  assert.equal(notices.length, 1);
});

test("returning to a room catches up only the participant's new messages", () => {
  const notices: RoomNotice[] = [];
  const tracker = new RoomAttention(
    (notice) => notices.push(notice),
    [],
    () => {},
  );
  tracker.name = "Vic";
  tracker.participants(
    ["Sam", "Vic"].map((name) => ({ id: name, name, role: "collaborator" })),
  );
  const entry = (day: number, content: string) => ({
    timestamp: new Date(Date.UTC(2026, 11, day)).toISOString(),
    item: {
      type: "user_message",
      text: content,
      clientMessageId: "message-" + day,
    },
  });
  const previous = [entry(1, "[Sam]\n@Vic old question")];
  tracker.history(previous);
  assert.equal(notices.length, 0);
  const updated = [
    ...previous,
    entry(5, "[Vic]\n@Vic personal note"),
    entry(6, "[Sam]\n@Vic, one more thing"),
    entry(7, "[Sam]\n@Someone else"),
  ];
  tracker.history(updated);
  tracker.history(updated);
  assert.deepEqual(
    notices.map((n) => [n.label, n.itemId]),
    [["Sam mentioned you.", "user:message-6"]],
  );
});
