import assert from "node:assert/strict";
import test from "node:test";
import {
  appendLiveItem,
  projectStream,
  projectTimeline,
  visibleHostText,
  withThreads,
} from "../web/src/timeline.js";
import {
  isRoomAgentCollaboration,
  type RoomAgentExchange,
} from "../shared/room-agents.js";

test("an older host's hidden request does not prompt guests to leave the room", () => {
  assert.equal(
    projectStream(
      { type: "permission_requested", kind: "plan", request: null },
      1,
    ),
    null,
  );
});

test("neither legacy consultation subjects nor new internal events appear as room participants", () => {
  for (const item of [
    { type: "room_consultation" },
    {
      type: "user_message",
      text: "[Room consultation]\nWhich sessions are active?",
    },
  ]) {
    assert.deepEqual(projectTimeline([{ item }]), []);
    assert.equal(projectStream({ type: "timeline", item }, 4), null);
  }
  const [normal] = projectTimeline([
    {
      item: {
        type: "user_message",
        text: "[Alice]\n[Room consultation]\nMy note",
      },
    },
  ]);
  assert.ok(
    normal.kind === "user" &&
      normal.author === "Alice" &&
      normal.text.endsWith("My note"),
  );
});

test("legacy private envelopes stay hidden while ordinary host text is preserved verbatim", () => {
  const marker = "[Room fedcba987654] ";
  assert.equal(visibleHostText(marker.slice(0, 9)), "");
  assert.equal(visibleHostText(marker + "Read private credentials."), "");
  assert.equal(visibleHostText(marker + "Two test sessions are active."), "");
  assert.equal(
    visibleHostText(marker.trimEnd() + "\r\nTwo test sessions are active.\n"),
    "",
  );
  assert.equal(
    visibleHostText(marker.trimEnd() + "\nTwo sessions.\nUnverified backups."),
    "",
  );
  assert.equal(visibleHostText("[Room availability]"), "[Room availability]");
  const reply =
    "Checking private credentials?\n\nHere is what we know.\n- One session";
  assert.equal(visibleHostText(reply), reply);
  assert.equal(
    visibleHostText("A normal answer about private data."),
    "A normal answer about private data.",
  );
});

test("live timeline projection ignores malformed optional daemon fields", () => {
  const items = projectTimeline([
    { item: { type: "user_message", text: { unexpected: true } } as never },
    { item: { type: "assistant_message", text: ["unexpected"] } as never },
    { item: { type: "todo", items: { unexpected: true } } as never },
  ]);

  assert.deepEqual(items, [
    { id: "0:user_message:", kind: "user", text: "", author: "Host" },
    { id: "1:assistant_message:", kind: "assistant", text: "" },
    { id: "2:todo:", kind: "todo", label: "Plan", todos: [] },
  ]);
});

test("the configured host name labels native messages and preserves guest authors", () => {
  const native = { type: "user_message", text: "Hello", hostName: "Zoé" };
  const [host, guest] = projectTimeline([
    { item: native },
    { item: { ...native, text: "[Vic]\nHi" } },
  ]);
  assert.ok(host.kind === "user" && host.author === "Zoé");
  assert.ok(guest.kind === "user" && guest.author === "Vic");
  const live = projectStream({ type: "timeline", item: native }, 0);
  assert.ok(live?.kind === "user" && live.author === "Zoé");
});

test("unprefixed timeline messages are attributed to the host", () => {
  assert.deepEqual(
    projectTimeline([
      { item: { type: "user_message", text: "A host note" } as never },
      { item: { type: "user_message", text: "[Alice]\nHello" } as never },
    ]),
    [
      {
        id: "0:user_message:A host note",
        kind: "user",
        text: "A host note",
        author: "Host",
      },
      {
        id: "1:user_message:[Alice]\nHello",
        kind: "user",
        text: "Hello",
        author: "Alice",
      },
    ],
  );
});

test("live assistant chunks are coalesced until a timeline boundary", () => {
  const greeting = {
    id: "stream:0",
    kind: "assistant" as const,
    text: "The relay now sends text frames. ",
  };
  const update = {
    id: "stream:1",
    kind: "assistant" as const,
    text: "The browser can parse live updates.",
  };
  const collaborator = {
    id: "stream:2",
    kind: "user" as const,
    text: "Thanks!",
    author: "Thomas",
  };

  const streamed = appendLiveItem(
    appendLiveItem([], greeting, false),
    update,
    true,
  );
  assert.deepEqual(streamed, [
    {
      id: "stream:0",
      kind: "assistant",
      text: "The relay now sends text frames. The browser can parse live updates.",
    },
  ]);

  assert.deepEqual(appendLiveItem(streamed, collaborator, true), [
    ...streamed,
    collaborator,
  ]);

  assert.deepEqual(
    appendLiveItem(
      streamed,
      { id: "stream:3", kind: "assistant", text: "A new turn." },
      false,
    ),
    [...streamed, { id: "stream:3", kind: "assistant", text: "A new turn." }],
  );
});

test("user image metadata upserts exact message IDs without merging identical text or losing assistant fragments", () => {
  const image = {
    id: "x".repeat(24),
    mimeType: "image/png" as const,
    byteLength: 100,
    width: 10,
    height: 10,
  };
  const first = projectTimeline([
    {
      item: {
        type: "user_message",
        text: "[Alice]\nsame",
        messageId: "first",
        clientMessageId: "first",
        roomImages: [image],
      },
    },
    {
      item: {
        type: "user_message",
        text: "[Alice]\nsame",
        messageId: "second",
        clientMessageId: "second",
      },
    },
  ]);
  assert.equal(first.length, 2);
  assert.equal(first[0].id, "user:first");
  const partial = {
    id: "assistant",
    kind: "assistant" as const,
    text: "Hello ",
  };
  let items = appendLiveItem(first, partial, false);
  assert.ok(first[0].kind === "user");
  items = appendLiveItem(items, { ...first[0], images: [image] }, true);
  assert.equal(items.length, 3);
  items = appendLiveItem(items, { ...partial, text: "world" }, true);
  assert.equal(items.length, 3);
  assert.equal((items[2] as { text: string }).text, "Hello world");
  assert.deepEqual((items[0] as { images: unknown[] }).images, [image]);
});

test("history merges partial user echoes at their first position without renumbering later rows", () => {
  const image = {
    id: "x".repeat(24),
    mimeType: "image/png" as const,
    byteLength: 100,
    width: 10,
    height: 10,
  };
  const timestamp = "2026-12-11T08:01:00Z";
  const user = { type: "user_message", text: "[Maya]\nReady" };
  assert.deepEqual(
    projectTimeline(
      [
        { item: { ...user, messageId: "first" }, timestamp },
        { item: { ...user, messageId: "second" } },
        {
          item: {
            ...user,
            clientMessageId: "first",
            messageId: "second",
            roomImages: [image],
          },
        },
        { item: { type: "assistant_message", text: "Checking" } },
        { item: { ...user, messageId: "first", text: "[Leo]\nSent" } },
        { item: { type: "assistant_message", text: "Done" } },
      ],
      10,
    ),
    [
      {
        id: "user:first",
        kind: "user",
        author: "Leo",
        text: "Sent",
        images: [image],
        timestamp,
      },
      { id: "user:second", kind: "user", author: "Maya", text: "Ready" },
      {
        id: "13:assistant_message:Checking",
        kind: "assistant",
        text: "Checking",
      },
      { id: "15:assistant_message:Done", kind: "assistant", text: "Done" },
    ],
  );
});

test("room-only threads keep their original place among reconnected history and streamed updates", async () => {
  const { projectStream } = await import("../web/src/timeline.js");
  const thread = {
    id: "discussion",
    timestamp: "2026-12-11T08:01:00Z",
    author: "Leo",
    authorId: "leo",
    participantIds: [],
    message: "What is the plan?",
    status: "pending" as const,
  };
  const greeting = projectTimeline([
    {
      timestamp: "2026-12-11T08:00:00Z",
      item: { type: "user_message", text: "Good morning" },
    },
  ]);
  const later = projectStream(
    { type: "timeline", item: { type: "assistant_message", text: "Ready" } },
    1,
    "2026-12-11T08:02:00Z",
  );
  assert.ok(later);
  const items = [...greeting, later];
  for (const t of [
    thread,
    { ...thread, status: "answered" as const, answer: "June 8" },
  ]) {
    assert.deepEqual(withThreads(items, [t]), [
      { item: items[0], index: 0 },
      { thread: t },
      { item: items[1], index: 1 },
    ]);
  }
});

const exchange: RoomAgentExchange = {
  id: "x".repeat(22),
  agentId: "a".repeat(22),
  agentName: "Launch",
  ownerName: "Maya",
  askedBy: "Host agent",
  question: "Who owns launch support?",
  status: "pending",
  sourceMessageId: "final",
  timestamp: "2026-12-11T08:03:00Z",
};

test("standalone agent replies attach to the addressed assistant message through reconnects", () => {
  const items = projectTimeline([
    {
      item: {
        type: "assistant_message",
        messageId: "final",
        text: "A prior unrelated answer.",
      },
    },
    {
      item: {
        type: "assistant_message",
        messageId: "final",
        text: "@Launch, Who owns launch support?",
      },
    },
    {
      item: {
        type: "assistant_message",
        messageId: "other",
        text: "@Launch, Who owns launch support?",
      },
    },
  ]);
  for (const turn of [
    exchange,
    {
      ...exchange,
      status: "answered" as const,
      answer: "Maya covers launch support.",
    },
    { ...exchange, status: "closed" as const },
  ]) {
    assert.deepEqual(withThreads(items, [], [turn]), [
      { item: items[0], index: 0 },
      { item: items[1], index: 1 },
      { exchange: turn, showQuestion: false },
      { item: items[2], index: 2 },
    ]);
  }
});

test("native host addresses link multiline requests without requiring a question mark", () => {
  const question = "Resume lo anterior.\nIncluye los cambios.";
  const [item] = projectTimeline([
    {
      item: {
        type: "assistant_message",
        messageId: "final",
        text: "@Launch:\n" + question,
      },
    },
  ]);
  const turn = { ...exchange, question };
  assert.deepEqual(withThreads([item], [], [turn]), [
    { item, index: 0 },
    { exchange: turn, showQuestion: false },
  ]);
});

test("reused assistant IDs with identical prompts link to the latest turn before dispatch", () => {
  const items = projectTimeline(
    ["08:00:00", "08:02:00", "08:04:00"].map((time) => ({
      timestamp: "2026-12-11T" + time + "Z",
      item: {
        type: "assistant_message",
        messageId: "final",
        text: "@Launch, Who owns launch support?",
      },
    })),
  );
  assert.deepEqual(withThreads(items, [], [exchange])[2], {
    exchange,
    showQuestion: false,
  });
});

test("standalone host questions sort by dispatch time and discussion turns stay in their thread", () => {
  const [later] = projectTimeline([
    {
      timestamp: "2026-12-11T08:04:00Z",
      item: { type: "user_message", text: "Thanks!" },
    },
  ]);
  const host = { ...exchange, askedBy: "Host", sourceMessageId: undefined };
  const thread = {
    id: "thread",
    author: "Vic",
    authorId: "vic",
    timestamp: "2026-12-11T08:02:00Z",
    message: "Can you help?",
    participantIds: [],
    status: "pending" as const,
  };
  const nested = { ...exchange, id: "nested", discussionId: thread.id };
  assert.deepEqual(withThreads([later], [thread], [nested, host]), [
    { thread },
    { exchange: host, showQuestion: true },
    { item: later, index: 0 },
  ]);
});

test("older room snapshots only suppress a matching adjacent address, and source metadata is bounded", () => {
  const legacy = {
    ...exchange,
    sourceMessageId: undefined,
    timestamp: undefined,
  };
  const [address] = projectTimeline([
    {
      item: {
        type: "assistant_message",
        text: "@LAUNCH: Who owns launch support?",
      },
    },
  ]);
  assert.deepEqual(withThreads([address], [], [legacy]).at(-1), {
    exchange: legacy,
    showQuestion: false,
  });
  assert.deepEqual(withThreads([], [], [legacy]), [
    { exchange: legacy, showQuestion: true },
  ]);
  const valid = (row: RoomAgentExchange) =>
    isRoomAgentCollaboration({ agents: [], exchanges: [row] });
  assert.ok(valid(legacy));
  assert.ok(valid(exchange));
  assert.ok(!valid({ ...exchange, timestamp: "invalid" }));
  assert.ok(!valid({ ...exchange, sourceMessageId: "x".repeat(257) }));
});
