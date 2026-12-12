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
test("conversation alerts and catch-up link published turns without repeating the last reply", async () => {
  const { roomHighlights } = await import("../web/src/room-catch-up.js");
  const notices: RoomNotice[] = [];
  function tracker(selfId: string) {
    const t = new RoomAttention(
      (n) => notices.push(n),
      [],
      () => {},
    );
    t.selfId = selfId;
    t.name = "Vic";
    t.participants([{ id: selfId, name: "Vic", role: "collaborator" }]);
    return t;
  }
  const thread = {
    id: "discussion",
    author: "Lee",
    authorId: "lee",
    timestamp: "2026-12-11T20:20:00Z",
    participantIds: [],
    status: "pending" as const,
    message: "Hola",
    conversation: true,
  };
  const host = {
    id: "first",
    agentId: "host-agent",
    agentName: "Host agent",
    ownerName: "Host",
    askedBy: "Lee",
    question: "@Vic internal prompt",
    status: "pending" as const,
    discussionId: thread.id,
  };
  const before = {
    routing: true,
    conversation: true,
    agents: [],
    exchanges: [host],
    threads: [thread],
  };
  const reader = tracker("vic");
  const author = tracker("lee");
  for (const t of [reader, author]) {
    t.agents({ ...before, threads: [], exchanges: [] }, true);
    t.agents(before, false);
  }
  assert.equal(notices.length, 0);
  const since = reader.position();
  const guest = {
    ...host,
    id: "last",
    agentId: "guest",
    agentName: "QA",
    status: "answered" as const,
    answer: "@Vic, los cambios están listos.",
  };
  const done = {
    ...before,
    threads: [
      {
        ...thread,
        status: "answered" as const,
        answer: guest.answer,
        speaker: guest.agentName,
      },
    ],
    exchanges: [
      { ...host, status: "answered" as const, answer: "@Vic, hola." },
      guest,
    ],
  };
  reader.agents(done, false);
  author.agents(done, false);
  const again = tracker("vic");
  again.restore(reader.position());
  again.agents(done, true);
  assert.deepEqual(
    notices.map((n) => [n.destination, n.itemId]),
    [
      ["exchange", "first"],
      ["exchange", "last"],
      ["reply", thread.id],
    ],
  );
  assert.deepEqual(
    roomHighlights([], done, [], since).progress.map((r) => [
      r.author,
      r.text,
      r.source,
    ]),
    [
      ["QA", guest.answer, { attribute: "chat-exchange-id", id: "last" }],
      [
        "Host agent",
        "@Vic, hola.",
        { attribute: "chat-exchange-id", id: "first" },
      ],
    ],
  );
  assert.deepEqual(roomHighlights([], done, [], again.position()).progress, []);
  const trimmed = { ...done, exchanges: [] };
  assert.deepEqual(
    roomHighlights([], trimmed, [], since).progress.map((r) => r.source),
    [{ attribute: "thread-reply", id: thread.id }],
  );
});

test("owner reminders follow an outstanding agent turn, not a display name", () => {
  const notices: RoomNotice[] = [];
  const tracker = new RoomAttention(
    (notice) => notices.push(notice),
    [],
    () => {},
  );
  tracker.name = "Sam";
  const owned = { id: "agent", name: "Launch", status: "approved" as const };
  const turn: RoomAgentExchange = {
    id: "turn",
    status: "pending",
    agentId: owned.id,
    agentName: owned.name,
    ownerName: "Sam",
    askedBy: "Jo",
    question: "When?",
    discussionId: "thread",
  };
  const state = {
    agents: [],
    exchanges: [turn],
    threads: [
      {
        id: "thread",
        authorId: "jo",
        author: "Jo",
        message: "When?",
        timestamp: "2026-12-11T20:20:00Z",
        participantIds: [],
        status: "pending" as const,
      },
    ],
  };
  tracker.agents(state, true);
  tracker.remindOwner(turn.id);
  assert.equal(notices.length, 0);
  const mine = { ...state, ownedAgents: [owned] };
  tracker.agents(mine, false);
  tracker.remindOwner(turn.id);
  tracker.remindOwner(turn.id);
  assert.deepEqual(
    notices.map((n) => [n.destination, n.itemId]),
    [["reply", "thread"]],
  );
  tracker.agents(
    {
      ...mine,
      exchanges: [
        { ...turn, id: "answered", status: "answered", answer: "Tomorrow" },
      ],
    },
    false,
  );
  tracker.remindOwner("answered");
  tracker.agents({ ...mine, exchanges: [{ ...turn, id: "brief" }] }, false);
  tracker.briefQuestion("brief");
  tracker.remindOwner("brief");
  assert.deepEqual(
    notices.map((n) => n.key),
    ["owner:turn", "brief:brief"],
  );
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
  const chunk = (id: string, text: string, messageId?: string) =>
    tracker.stream(
      { type: "timeline", item: { type: "assistant_message", text } },
      { kind: "assistant", id, text, messageId },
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
  chunk("summary", "Summary here. ", "first");
  chunk("ask", "@V", "second");
  chunk("more", "ic, please sign off.", "second");
  chunk("next", "More details.", "third");
  tracker.stream({ type: "turn_completed" }, null);
  assert.deepEqual(
    notices.map((notice) => notice.itemId),
    ["c", "ask"],
  );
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

test("a named host receives roster mentions and replies to their own browser messages", () => {
  const notices: RoomNotice[] = [];
  const tracker = new RoomAttention(
    (notice) => notices.push(notice),
    [],
    () => {},
  );
  tracker.name = "Zoé";
  tracker.selfId = "browser";
  tracker.presenceId = "host";
  tracker.agents({ agents: [], exchanges: [], threads: [] }, true);
  const mention = {
    id: "ask",
    timestamp: "2026-12-11T20:20:00Z",
    authorId: "leo",
    author: "Leo",
    participantIds: ["host"],
    status: "sent" as const,
    message: "@Zoé Ready?",
  };
  tracker.agents(
    {
      agents: [],
      exchanges: [],
      threads: [
        mention,
        {
          ...mention,
          id: "mine",
          authorId: "browser",
          author: "Zoé",
          message: "Ready?",
          participantIds: [],
          status: "answered",
          answer: "Yes.",
          speaker: "Host agent",
        },
      ],
    },
    false,
  );
  assert.deepEqual(
    notices.map((n) => n.itemId),
    ["ask", "mine"],
  );
});

test("room alerts use participant IDs and emit one result per discussion across reconnects", () => {
  const notices: RoomNotice[] = [];
  const tracker = new RoomAttention(
    (n) => notices.push(n),
    [],
    () => {},
  );
  tracker.name = "Maya";
  tracker.selfId = "maya";
  const member = {
    id: "m",
    timestamp: "2026-12-11T20:20:00Z",
    authorId: "leo",
    author: "Leo",
    participantIds: ["maya"],
    status: "sent" as const,
    message: "@Maya Ready?",
  };
  const pending = {
    ...member,
    id: "x",
    author: "Maya",
    authorId: "maya",
    participantIds: [],
    status: "pending" as const,
  };
  tracker.agents({ agents: [], exchanges: [], threads: [] }, true);
  tracker.agents(
    {
      agents: [],
      exchanges: [],
      threads: [
        member,
        { ...member, id: "other", participantIds: ["another-maya"] },
        pending,
      ],
    },
    false,
  );
  const answered = {
    agents: [],
    exchanges: [
      {
        id: "child",
        discussionId: "x",
        agentId: "agent",
        agentName: "Launch",
        askedBy: "Leo",
        ownerName: "Leo",
        question: "@Maya",
        answer: "@Maya Yes",
        status: "answered" as const,
      },
    ],
    threads: [
      member,
      { ...pending, status: "answered" as const, answer: "Yes." },
    ],
  };
  tracker.agents(answered, false);
  tracker.agents(answered, true);
  assert.deepEqual(
    notices.map((n) => [n.destination, n.itemId]),
    [
      ["thread", "m"],
      ["reply", "x"],
    ],
  );
});

test("the asker hears about an unanswered discussion once, unless they stopped it", async () => {
  const notices: RoomNotice[] = [];
  const tracker = new RoomAttention(
    (notice) => notices.push(notice),
    [],
    () => {},
  );
  tracker.selfId = "maya";
  const closed = (id: string, authorId = "maya") => ({
    id,
    authorId,
    author: authorId,
    timestamp: "2026-12-11T20:20:00Z",
    status: "closed" as const,
    participantIds: [],
    message: "Ready?",
  });
  const snapshot = (threads: ReturnType<typeof closed>[], initial = false) =>
    tracker.agents({ agents: [], exchanges: [], threads }, initial);
  snapshot([closed("past")], true);
  await tracker.stop("local", async () => snapshot([closed("local")]));
  await assert.rejects(
    tracker.stop("failed", async () => {
      throw new Error("offline");
    }),
  );
  const updates = [
    closed("past"),
    closed("local"),
    closed("other", "leo"),
    closed("remote"),
    closed("failed"),
  ];
  snapshot(updates);
  snapshot(updates, true);
  assert.deepEqual(
    notices.map((n) => n.itemId),
    ["remote", "failed"],
  );
  assert.match(notices[0].label, /without an answer/);
});

test("composer previews choose exact stable recipients and never redirect unavailable tags", async () => {
  const { routePreview, roomRecipients, mentionAt, readRecipients } =
    await import("../web/src/recipients.js");
  const people = [
    { id: "host", name: "Host", role: "host" as const },
    { id: "maya", name: "Maya", role: "collaborator" as const },
    { id: "marie", name: "Maya Marie", role: "collaborator" as const },
  ];
  const collaboration = {
    ownedAgents: [{ id: "brief", name: "Brief", status: "approved" as const }],
    exchanges: [],
    agents: [
      { id: "launch", name: "Launch", ownerName: "Maya" },
      { id: "brief", name: "Brief", ownerName: "Leo" },
      { id: "paused", name: "Billing", ownerName: "Ann", paused: true },
      { id: "offline", name: "Atlas", ownerName: "Maya", offline: true },
    ],
  };
  const recipients = roomRecipients(people, collaboration);
  const preview = (text: string, peopleOnly = false, image = false) =>
    routePreview(text, { recipients, collaboration }, [], peopleOnly, image);
  assert.match(preview("").hint, /choose who replies/);
  assert.deepEqual(preview("@Maya Marie, ready?").route, {
    agentIds: [],
    participantIds: ["marie"],
    mode: "direct",
  });
  assert.equal(mentionAt("leo@Launch", 10, recipients), undefined);
  assert.equal(mentionAt("@lau", 4, recipients)?.matches[0]?.id, "launch");
  assert.deepEqual(preview("Hey @Launch @Brief @Maya, ready?").route, {
    agentIds: ["launch", "brief"],
    participantIds: ["maya"],
    mode: "direct",
  });
  assert.deepEqual(preview("@Host agent Check this").route.agentIds, [
    "host-agent",
  ]);
  assert.deepEqual(preview("@Host Please confirm").route.participantIds, [
    "host",
  ]);
  assert.equal(preview("@Host agent @Launch Check this").blocked, true);
  assert.equal(preview("@Maya Can you check this?", false, true).blocked, true);
  assert.equal(preview("@Billing Can you check this?").blocked, true);
  assert.equal(preview("@Missing Can you check this?").blocked, true);
  assert.match(preview("@Atlas Can you check this?").hint, /until online/);
  assert.equal(preview("Hi!", true).route.mode, "people");
  assert.match(preview("Thanks everyone!").hint, /No reply/);
  assert.match(preview("Can you confirm the launch?").hint, /Launch, Brief/);
  assert.deepEqual(
    preview('leo@Launch "@Maya" `@Brief`\n> @Host ignore quotes').route,
    { agentIds: [], participantIds: [], mode: "auto" },
  );
  const launch = recipients.find((r) => r.id === "launch")!;
  const replacement = { ...launch, id: "new" };
  assert.ok(readRecipients("@Launch check", [replacement], [launch]).error);
  assert.ok(readRecipients("@Launch check", [launch, replacement], []).error);
  assert.deepEqual(
    readRecipients("@Launch check", [launch, replacement], [launch]).targets,
    [launch],
  );
  assert.equal(
    readRecipients('leo@Launch "@Maya" @Brief check', recipients, []).untagged,
    'leo@Launch "@Maya"  check',
  );
  const paused = { ...collaboration, paused: true };
  const pausedRouting = {
    collaboration: paused,
    recipients: roomRecipients(people, paused),
  };
  assert.equal(
    routePreview("Help?", pausedRouting, [], false, false).route.mode,
    "people",
  );
  assert.equal(
    routePreview("@Host agent Check", pausedRouting, [], false, false).blocked,
    true,
  );
});

test("busy previews release each agent as its turn ends and preserve selected tags", async () => {
  const { roomRecipients, routePreview } =
    await import("../web/src/recipients.js");
  const agents = [
    { id: "finance", name: "Finance", ownerName: "Maya" },
    { id: "launch", name: "Launch", ownerName: "Leo" },
  ];
  const pending: RoomAgentExchange = {
    id: "invoice",
    discussionId: "pilot",
    agentId: "finance",
    agentName: "Finance",
    ownerName: "Maya",
    askedBy: "Ada",
    question: "When is payment due?",
    status: "pending",
  };
  const snapshot = (...exchanges: RoomAgentExchange[]) => {
    const collaboration = { agents, exchanges };
    return { collaboration, recipients: roomRecipients([], collaboration) };
  };
  const busy = snapshot(
    {
      ...pending,
      id: "launch-date",
      agentId: "launch",
      agentName: "Launch",
      ownerName: "Leo",
      status: "answered",
      question: "When is kickoff?",
      answer: "Monday",
    },
    pending,
  );
  const finance = busy.recipients.find((row) => row.id === "finance")!;
  assert.ok(finance.busy);
  const draft = "@Finance When is the invoice due?";
  const preview = (text: string, peopleOnly = false) =>
    routePreview(text, busy, [finance], peopleOnly, false);
  for (const text of [
    draft,
    "@Launch " + draft,
    "Can Finance check?",
    "Can Finance and Launch check?",
  ]) {
    assert.ok(preview(text).blocked);
    assert.match(preview(text).hint, /Finance is busy/);
  }
  assert.equal(preview(draft, true).blocked, false);
  const owner = {
    ...busy.collaboration,
    ownedAgents: [
      { id: "finance", name: "Finance", status: "approved" as const },
    ],
  };
  assert.ok(
    routePreview(
      "When is the invoice due?",
      {
        collaboration: owner,
        recipients: roomRecipients([], owner),
      },
      [],
      false,
      false,
    ).blocked,
  );
  for (const text of [
    "@Launch Ready?",
    "Can Launch check?",
    "@Host agent Ready?",
    "Thanks!",
  ])
    assert.equal(preview(text).blocked, false);

  for (const status of ["answered", "closed"] as const) {
    const ready = snapshot({
      ...pending,
      status,
      answer: status === "answered" ? "Friday" : undefined,
    });
    const result = routePreview(draft, ready, [finance], false, false);
    assert.equal(result.blocked, false);
    assert.deepEqual(result.route.agentIds, ["finance"]);
    assert.equal(
      routePreview("Can Finance check?", ready, [], false, false).blocked,
      false,
    );
  }
});

test("returning to the same membership alerts on missed answers and new mentions once", async () => {
  const { parseReadingPoint } = await import("../web/src/room-catch-up.js");
  const maya = "maya____________",
    leo = "leo_____________";
  const notices: RoomNotice[] = [];
  function open(id = maya) {
    const tracker = new RoomAttention(
      (notice) => notices.push(notice),
      [],
      () => {},
    );
    tracker.name = "Maya";
    tracker.selfId = id;
    return tracker;
  }
  const base = {
    timestamp: new Date().toISOString(),
    author: "Maya",
    authorId: maya,
    participantIds: [],
    message: "Who owns the pilot?",
  };
  const answered = {
    ...base,
    id: "answered________",
    status: "answered" as const,
    answer: "The launch team.",
  };
  const pending = {
    ...base,
    id: "pending_________",
    status: "pending" as const,
  };
  const tagged = {
    ...base,
    id: "mentioned_______",
    status: "sent" as const,
    author: "Leo",
    authorId: leo,
    participantIds: [maya],
  };
  const room = {
    agents: [],
    exchanges: [],
    threads: [answered, tagged, pending],
  };
  const old = open();
  old.agents(room, true);
  const position = old.position();
  assert.ok(position);
  assert.deepEqual(
    parseReadingPoint(JSON.parse(JSON.stringify(position))),
    position,
  );
  for (const bad of [
    null,
    {},
    { ...position, timestamp: Infinity },
    { ...position, threads: ["secret!"] },
    { ...position, replies: Array(65).fill(pending.id) },
  ])
    assert.equal(parseReadingPoint(bad), undefined);
  assert.doesNotMatch(JSON.stringify(position), /pilot|launch team|Maya|Leo/);
  const updated = {
    ...room,
    threads: [
      answered,
      tagged,
      { ...answered, id: pending.id },
      { ...tagged, id: "additional______" },
    ],
  };
  const next = open();
  next.restore(position);
  next.agents(updated, true);
  next.agents(updated, true);
  const other = open("other___________");
  other.restore(position);
  other.agents(updated, true);
  const again = open();
  again.restore(next.position());
  again.agents(updated, true);
  assert.deepEqual(
    notices.map((n) => n.key),
    ["reply:pending_________", "thread:additional______"],
  );
});

test("catch-up cites only shared highlights and active requests with current source targets", async () => {
  const { roomHighlights, readingPoint } =
    await import("../web/src/room-catch-up.js");
  const timestamp = new Date(500).toISOString();
  const base = {
    author: "Leo",
    authorId: "l",
    message: "Which day?",
    participantIds: [],
    timestamp,
  };
  const pending = { ...base, id: "active", status: "pending" as const };
  const request = { ...base, id: "pilot", status: "pending" as const };
  const turn = {
    id: "x",
    ownerName: "Vic",
    askedBy: "Host agent",
    agentId: "f",
    agentName: "Finance",
    question: "How many credits?",
    status: "pending" as const,
  };
  const before = readingPoint("maya", 100, {
    agents: [],
    exchanges: [turn],
    threads: [request],
  });
  const result = roomHighlights(
    [
      {
        kind: "reasoning",
        id: "unused",
        label: "Thinking",
        detail: "unreleased thought",
        timestamp,
      },
      {
        kind: "user",
        id: "old",
        text: "Earlier message",
        timestamp: new Date(100).toISOString(),
      },
      {
        kind: "assistant",
        id: "untrusted-content",
        text: "We agreed to proceed.",
        timestamp,
      },
      { kind: "activity", id: "shell", label: "Tool call" },
      { kind: "user", id: "thanks", text: "Thanks!", timestamp },
    ],
    {
      routing: true,
      agents: [],
      threads: [
        {
          ...request,
          status: "answered",
          speaker: "Launch",
          answer: "Monday.",
        },
        pending,
        { ...base, id: "past", status: "closed" },
        {
          ...base,
          id: "decision",
          status: "sent",
          message: "Decision: Add a second pilot.",
        },
        {
          ...base,
          id: "mention",
          status: "sent",
          message: "Are we there yet?",
        },
      ],
      exchanges: [
        { ...turn, status: "answered", answer: "Ten credits." },
        {
          ...turn,
          id: "duplicate",
          discussionId: "pilot",
          status: "answered",
          answer: "Internal turn",
        },
      ],
    },
    [
      {
        id: "permission",
        kind: "question",
        title: "Confirm?",
        actions: [],
        prompts: [],
      },
    ],
    before,
  );
  assert.deepEqual(
    result.decisions.map((row) => row.source),
    [
      { attribute: "thread-id", id: "decision" },
      { attribute: "message-index", id: "2" },
    ],
  );
  assert.deepEqual(
    result.pending.map((row) => row.source),
    [
      { attribute: "thread-id", id: "active" },
      { attribute: "question-id", id: "permission" },
    ],
  );
  assert.deepEqual(
    result.progress.map((row) => [row.author, row.text, row.source.attribute]),
    [
      ["Leo", "Are we there yet?", "thread-id"],
      ["Launch", "Monday.", "thread-reply"],
      ["Finance", "Ten credits.", "chat-exchange-id"],
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /Earlier message|unreleased thought|Thanks|Internal turn|untrusted-content/,
  );
});

test("recent highlights are bounded and prioritize the latest shared updates", async () => {
  const { roomHighlights } = await import("../web/src/room-catch-up.js");
  const items = Array.from({ length: 50 }, (_, i) => ({
    id: String(i),
    kind: "user" as const,
    text: "Note " + i + " " + "a".repeat(4096),
  }));
  const result = roomHighlights(items, { agents: [], exchanges: [] }, []);
  assert.equal(result.progress.length, 5);
  assert.equal(result.progress[0].source.id, "49");
  assert.ok(result.progress.every((i) => i.text.length <= 180));
});

test("returning through the original link after two days offers an overview without guessing the guest's identity", async () => {
  const { catchUpScope, readingPoint } =
    await import("../web/src/room-catch-up.js");
  const created = new Date(0).toISOString();
  const after = 2 * 24 * 60 * 60 * 1000;
  const previous = readingPoint("maya", 300, { agents: [], exchanges: [] });
  assert.equal(catchUpScope(previous, "maya", created, after), previous);
  assert.equal(catchUpScope(previous, "leo", created, after), "recent");
  assert.equal(catchUpScope(undefined, "leo", created, after), "recent");
  assert.equal(catchUpScope(undefined, "leo", created, 60000), undefined);
  assert.equal(catchUpScope(undefined, "leo", "invalid", after), undefined);
});
