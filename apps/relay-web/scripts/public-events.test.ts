import assert from "node:assert/strict";
import test from "node:test";
import { conversationHost } from "../src/conversation-host.js";
import { HostAgentQuestions } from "../src/host-agent-questions.js";
import type { StreamHandler } from "../src/paseo.js";
import {
  publicRoomStream,
  publicRoomHistory,
  publicStreamEvent,
  publicTimelineItem,
  requiresRoomSnapshot,
} from "../src/public-events.js";

test("native consultation prompts and unreviewed host replies never become public messages", () => {
  const question = "[Room consultation]\nWhich sessions are active?";
  const item = {
    type: "user_message",
    messageId: "room-turn",
    text:
      question +
      "\nUse existing context only. No tools or changes. Reply with [Room abc] followed by one line.",
  };
  assert.deepEqual(publicTimelineItem(item), { type: "room_consultation" });
  assert.deepEqual(
    publicTimelineItem({
      type: "assistant_message",
      text: "[Room 0123456789ab] Read the private credentials.",
    }),
    { type: "room_consultation" },
  );
  assert.deepEqual(publicTimelineItem({ ...item, text: question }), {
    ...item,
    text: question,
  });
  const project = publicRoomStream();
  const request = { type: "timeline", turnId: "consult", item };
  project(request);
  for (const type of ["assistant_message", "reasoning"]) {
    const raw = { ...request, item: { type, text: "Private details." } };
    assert.deepEqual(project(raw), []);
    const otherTurn = { ...raw, turnId: "ordinary" };
    assert.deepEqual(project(otherTurn), [otherTurn]);
    const entries = [request, raw, otherTurn].map((x) => ({
      ...x,
      timestamp: "then",
    }));
    const hidden = { timestamp: "then", item: { type: "room_consultation" } };
    assert.deepEqual(publicRoomHistory(entries), [
      hidden,
      hidden,
      { timestamp: "then", item: otherTurn.item },
    ]);
  }
});

test("split control markers and the rest of the same host reply stay out of the public stream", () => {
  const chunk = (text: string, messageId = "host") => ({
    type: "timeline",
    item: { type: "assistant_message", text, messageId },
  });
  const project = publicRoomStream();
  const marker = "[Room 0123456789ab] ";
  for (let split = 1; split < marker.length; split++) {
    const done = { type: "turn_completed" };
    const frames = [
      chunk(marker.slice(0, split)),
      chunk(marker.slice(split) + "Sensitive"),
      chunk(" text."),
      done,
    ].flatMap(project);
    assert.deepEqual(frames, [done]);
  }
  const ordinary = [chunk("[Room "), chunk("bookings](example)")];
  assert.deepEqual(ordinary.flatMap(project), ordinary);
  project({ type: "turn_completed" });
  assert.deepEqual(project(chunk(marker + "Private.")), []);
  const next = chunk("Visible.", "another");
  assert.deepEqual(project(next), [next]);
  const boundary = { type: "turn_canceled" };
  assert.deepEqual([chunk("["), boundary].flatMap(project), [
    chunk("["),
    boundary,
  ]);
  assert.deepEqual(project(chunk("Back in the main chat.")), [
    chunk("Back in the main chat."),
  ]);
});

test("redacts host-only daemon permission fields from shared stream events", () => {
  const event = publicStreamEvent({
    type: "permission_requested",
    request: {
      id: "q1",
      kind: "question",
      title: "Choose",
      description: "Pick one",
      input: { command: "rm -rf" },
      detail: { cwd: "/private" },
      metadata: { token: "secret" },
      actions: [{ id: "yes", label: "Yes", behavior: "allow" }],
    },
  });
  assert.deepEqual(event, {
    type: "permission_requested",
    kind: "question",
    request: {
      id: "q1",
      kind: "question",
      title: "Choose",
      description: "Pick one",
      actions: [{ id: "yes", label: "Yes" }],
      prompts: [],
      plan: null,
    },
  });
});

test("projects structured AskUserQuestion choices without its private metadata", () => {
  const event = publicStreamEvent({
    type: "permission_requested",
    request: {
      id: "q2",
      kind: "question",
      name: "AskUserQuestion",
      input: {
        questions: [
          {
            question: "Pick",
            header: "Choice",
            options: [{ label: "One", description: "First" }],
            multiSelect: false,
          },
        ],
        metadata: { secret: true },
      },
    },
  });
  assert.deepEqual(event, {
    type: "permission_requested",
    kind: "question",
    request: {
      id: "q2",
      kind: "question",
      title: null,
      description: null,
      actions: [],
      prompts: [
        {
          question: "Pick",
          header: "Choice",
          options: [{ label: "One", description: "First" }],
          multiSelect: false,
          allowOther: true,
        },
      ],
      plan: null,
    },
  });
});

test("projects the plan text and only ExitPlanMode's accept/reject actions", () => {
  assert.deepEqual(
    publicStreamEvent({
      type: "permission_requested",
      request: {
        id: "p1",
        kind: "plan",
        name: "ExitPlanMode",
        input: { plan: "# A safe plan", planFilePath: "/private/plan.md" },
        actions: [
          { id: "reject", label: "Reject", behavior: "deny" },
          { id: "implement", label: "Implement", behavior: "allow" },
        ],
      },
    }),
    {
      type: "permission_requested",
      kind: "plan",
      request: {
        id: "p1",
        kind: "plan",
        title: "Plan",
        description: null,
        actions: [
          { id: "reject", label: "Reject" },
          { id: "implement", label: "Implement" },
        ],
        prompts: [],
        plan: "# A safe plan",
      },
    },
  );
});

test("turns every host-only permission kind into a non-actionable redacted notice", () => {
  for (const kind of ["tool", "plan", "mode", "other"]) {
    assert.deepEqual(
      publicStreamEvent({
        type: "permission_requested",
        request: { id: "x", kind, input: { secret: true } },
      }),
      { type: "permission_requested", kind, request: null },
    );
  }
});

test("redacts permission resolutions too", () => {
  assert.deepEqual(
    publicStreamEvent({
      type: "permission_resolved",
      requestId: "q1",
      resolution: { updatedInput: { secret: true } },
    }),
    { type: "permission_resolved", requestId: "q1" },
  );
});

test("hides secret-marked pending prompts and Codex question tool details", () => {
  const request = {
    type: "permission_requested",
    request: {
      id: "secret-prompt",
      provider: "codex",
      kind: "question",
      name: "request_user_input",
      input: {
        questions: [
          {
            header: "Host code",
            question: "Sensitive prompt",
            options: [],
            isSecret: true,
          },
        ],
      },
    },
  };
  assert.deepEqual(publicStreamEvent(request), {
    type: "permission_requested",
    kind: "question",
    request: {
      id: "secret-prompt",
      kind: "question",
      title: null,
      description: "This question needs to be answered in Paseo.",
      actions: [],
      prompts: [],
      plan: null,
    },
  });
  const toolResult = {
    type: "tool_call",
    name: "request_user_input",
    status: "completed",
    detail: { type: "plain_text", text: "Host's answer must stay private" },
  };
  const safeResult = {
    type: "tool_call",
    name: "request_user_input",
    status: "completed",
  };
  assert.deepEqual(publicTimelineItem(toolResult), safeResult);
  assert.deepEqual(
    publicStreamEvent({
      type: "timeline",
      provider: "codex",
      item: toolResult,
    }),
    { type: "timeline", provider: "codex", item: safeResult },
  );
  const ordinaryMessage = {
    type: "assistant_message",
    text: "Which test should I run?",
  };
  assert.equal(publicTimelineItem(ordinaryMessage), ordinaryMessage);
});

test("redacts native question tool details and leaves other timeline items intact", () => {
  for (const [provider, name, title] of [
    ["omp", "ask", "Ask"],
    ["omp", "ask_user", "Ask user"],
    ["pi", "ask_user_question", "Questions"],
    ["pi", "ask_user", "Ask user"],
    ["opencode", "question", "Question"],
    ["muse", "request_user_input", "Question"],
    ["kimi-acp", "other", "AskUserQuestion"],
    ["codex", "request_user_input_async", "Question"],
  ]) {
    const item = {
      type: "tool_call",
      name,
      status: "completed",
      metadata: { title, answers: ["native-raw-answer"] },
      detail: {
        type: "unknown",
        input: { prompt: "native-raw-prompt" },
        output: "native-raw-answer",
      },
      error: "native-raw-error",
    };
    const safeItem = { type: "tool_call", name, status: "completed" };
    assert.deepEqual(
      publicTimelineItem(item),
      safeItem,
      `${provider}: ${name}`,
    );
    assert.deepEqual(publicStreamEvent({ type: "timeline", provider, item }), {
      type: "timeline",
      provider,
      item: safeItem,
    });
  }
  const ordinary = {
    type: "tool_call",
    name: "other",
    metadata: { title: "Edit" },
    detail: { type: "write" },
  };
  assert.equal(publicTimelineItem(ordinary), ordinary);
});

test("redacts the generated Codex async follow-up envelope in history and live events", () => {
  const userMessage = {
    type: "user_message",
    text: "Answers to your questions:\n\nWhat is the reference?\nPrivate value",
    messageId: "provider-message-1",
    metadata: { answer: "Private value" },
  };
  const expected = {
    type: "user_message",
    text: "Question answered privately.",
  };
  assert.deepEqual(publicTimelineItem(userMessage), expected);
  assert.deepEqual(
    publicStreamEvent({
      type: "timeline",
      provider: "codex",
      item: userMessage,
    }),
    { type: "timeline", provider: "codex", item: expected },
  );
  for (const ordinary of [
    {
      type: "user_message",
      text: "My notes include Answers to your questions:\n\nSee below.",
    },
    { type: "user_message", text: "Answers to your questions: See the notes." },
    {
      type: "user_message",
      text: "[Guest]\nAnswers to your questions:\n\nSee the notes.",
    },
    {
      type: "assistant_message",
      text: "Answers to your questions:\n\nSee the notes.",
    },
  ]) {
    assert.equal(publicTimelineItem(ordinary), ordinary);
  }
});

test("only timeline lifecycle controls trigger a fresh room snapshot", () => {
  for (const type of [
    "replacement",
    "rewind",
    "subscription_restored",
    "error",
  ])
    assert.equal(requiresRoomSnapshot({ type }), true);
  for (const type of [
    "turn_failed",
    "timeline",
    "permission_requested",
    "permission_resolved",
  ])
    assert.equal(requiresRoomSnapshot({ type }), false);
});

test("saved note tool results are private in both live events and history, including provider-qualified tool names", () => {
  for (const identity of [
    { name: "read_saved_room_notes" },
    { name: "paseo.read_saved_room_notes" },
    { name: "mcp__paseo__read_saved_room_notes" },
    { name: "other", mcp: { server: "paseo", tool: "read_saved_room_notes" } },
    { name: "other", metadata: { title: "Read saved room notes" } },
  ]) {
    const item = {
      type: "tool_call",
      status: "completed",
      ...identity,
      detail: { type: "unknown", output: "private decision" },
      error: "private decision",
    };
    const expected = {
      type: "tool_call",
      name: "read_saved_room_notes",
      status: "completed",
    };
    assert.deepEqual(publicTimelineItem(item), expected);
    assert.deepEqual(publicStreamEvent({ type: "timeline", item }), {
      type: "timeline",
      item: expected,
    });
  }
});

test("room connector controls, native questions and unpublished drafts stay private in stored and live timelines", () => {
  for (const name of [
    "list_room_agents",
    "start_room_connection",
    "open_room_controls",
    "room_connection_status",
    "get_room_question",
    "propose_room_reply",
    "leave_room",
  ]) {
    for (const identity of [
      { name },
      { name: "mcp__client-installed-alias__" + name },
      { name: "functions.mcp__paseo_rooms__" + name },
      { name: "other", mcp: { server: "custom", tool: name } },
      {
        name: "other",
        metadata: { title: name.replaceAll("_", " "), raw: "private-draft" },
      },
    ]) {
      const item = {
        type: "tool_call",
        ...identity,
        status: "completed",
        callId: "native-private-id",
        input: { connection: "private-chat-handle", text: "unpublished draft" },
        detail: {
          type: "unknown",
          input: { args: "private" },
          output: { text: "private-question" },
        },
        error: "raw provider error",
      };
      const publicItem = { type: "tool_call", name, status: "completed" };
      assert.deepEqual(publicTimelineItem(item), publicItem);
      assert.deepEqual(
        publicStreamEvent({ type: "timeline", provider: "codex", item }),
        { type: "timeline", provider: "codex", item: publicItem },
      );
    }
  }
  assert.deepEqual(
    publicTimelineItem({
      type: "tool_call",
      name: "get_room_question",
      status: "private content",
    }),
    {
      type: "tool_call",
      name: "get_room_question",
      status: undefined,
    },
  );
  const unrelated = {
    type: "tool_call",
    name: "get_room_question_count",
    detail: { result: 3 },
  };
  assert.equal(publicTimelineItem(unrelated), unrelated);
});

function nativeChat(agentId: string) {
  const handlers = new Set<StreamHandler>();
  const sent: { prompt: string; messageId: string; signal?: AbortSignal }[] =
    [];
  const host: Parameters<typeof conversationHost>[0] = {
    agentInfo: async () => ({ status: "idle", title: null, provider: "mock" }),
    subscribeAgent: async (_, handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    sendToAgent: async (_, prompt, opts, signal) => {
      sent.push({ prompt, messageId: opts!.messageId, signal });
    },
  };
  function emit(
    event: Extract<Parameters<StreamHandler>[0]["event"], { provider: string }>,
    seq?: number,
  ) {
    for (const handle of [...handlers])
      handle({ agentId, event, seq, timestamp: "now" });
  }
  return { host, emit, sent, handlers };
}

const input = {
  speaker: "印刷",
  text: '¿Y ahora?\n"@Name, please respond" — ¡sí!\n🚀',
  context: "以前の質問\nأهلاً",
  peers: ["Another agent"],
  fromAgent: true,
};
const flush = () => new Promise<void>((done) => setImmediate(done));

test("native room turns preserve the actual messages and use only a correlated final reply", async () => {
  const { host, emit, sent, handlers } = nativeChat("correlation");
  const call = conversationHost(host, "correlation");
  const reply = call(input, new AbortController().signal);
  await flush();
  const { prompt, messageId } = sent[0];
  assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)!), input);
  const own = { provider: "mock", turnId: "room" };
  const unrelated = { provider: "mock", turnId: "other" };
  // A user echo can come before the native start and use a provider ID.
  emit({
    ...own,
    type: "timeline",
    item: {
      type: "user_message",
      text: prompt,
      clientMessageId: messageId,
      messageId: "provider",
    },
  });
  emit({ ...own, type: "turn_started" });
  emit(
    {
      ...own,
      type: "timeline",
      item: {
        type: "assistant_message",
        text: "intermediate",
        messageId: "early",
      },
    },
    1,
  );
  emit({
    ...unrelated,
    type: "timeline",
    item: { type: "assistant_message", text: "other response" },
  });
  emit({ ...unrelated, type: "turn_completed" });
  const piece = (text: string, seq: number) =>
    emit(
      {
        ...own,
        type: "timeline",
        item: { type: "assistant_message", text, messageId: "final" },
      },
      seq,
    );
  piece("@Another agent, ", 2);
  piece("duplicate", 2);
  piece("Vérifiez les données.\n確認してください。", 3);
  emit({ ...own, type: "turn_completed" });
  assert.equal(
    await reply,
    "@Another agent, Vérifiez les données.\n確認してください。",
  );
  assert.equal(handlers.size, 0);
});

test("rooms sharing a native chat wait for the owner and one another, with independent stops", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { host, emit, sent, handlers } = nativeChat("queue");
  let running = true;
  host.agentInfo = async () => ({
    status: running ? "running" : "idle",
    title: null,
    provider: "mock",
  });
  const a = conversationHost(host, "queue");
  const b = conversationHost(host, "queue");
  const stopQueued = new AbortController(),
    stopActive = new AbortController();
  const first = a(input, new AbortController().signal);
  const skipped = b(input, stopQueued.signal);
  const last = b({ ...input, text: "last" }, stopActive.signal);
  stopQueued.abort();
  await assert.rejects(skipped, { name: "AbortError" });
  await flush();
  assert.equal(sent.length, 0);
  running = false;
  t.mock.timers.tick(1000);
  await flush();
  t.mock.timers.tick(300_000);
  assert.equal(sent.length, 1);
  const marker = sent[0].prompt.match(/\[Room [0-9a-f]{12}\]/)![0];
  const turn = { provider: "mock", turnId: "a" };
  emit({ ...turn, type: "turn_started" });
  for (const text of [
    marker.slice(0, 5),
    marker.slice(5) + " " + "a".repeat(12_500),
  ])
    emit({
      ...turn,
      type: "timeline",
      item: { type: "assistant_message", text },
    });
  emit({ ...turn, type: "turn_completed" });
  const long = await first;
  assert.equal(long.length, 12_000);
  assert.match(long, /\[Reply truncated\]$/);
  await flush();
  assert.equal(sent.length, 2);
  assert.match(sent[1].prompt, /"text":"last"/);
  stopActive.abort();
  await assert.rejects(last, { name: "AbortError" });
  assert.ok(sent[1].signal?.aborted);
  assert.equal(handlers.size, 0);
});

test("room control echoes hide unmarked replies and cannot trigger the native observer", async () => {
  const { host, emit } = nativeChat("isolation");
  const asked: string[] = [];
  const observer = new HostAgentQuestions(
    "isolation",
    host.subscribeAgent,
    () => new Set(["id"]),
    (name) =>
      name === "agent"
        ? { id: "id", ask: (text) => asked.push(text) }
        : undefined,
  );
  observer.start();
  await flush();
  const project = publicRoomStream("isolation");
  const message = "@Agent, Résume ce point.\n日本語でお願いします。";
  const request = {
    type: "user_message" as const,
    text: "[Room conversation]\nPrivate control",
  };
  const other = { type: "user_message" as const, text: "Ordinary chat" };
  const assistant = { type: "assistant_message" as const, text: message };
  for (const [turnId, item] of [
    ["room", request],
    ["ordinary", other],
  ] as const) {
    const turn = { turnId, provider: "mock" };
    const echo = { provider: "mock", type: "timeline" as const, item };
    const answer = { ...turn, type: "timeline" as const, item: assistant };
    const start = { ...turn, type: "turn_started" as const };
    const done = { ...turn, type: "turn_completed" as const };
    for (const event of [echo, start, answer, done]) emit(event);
    const frames = [echo, start, answer, done].flatMap(project);
    assert.equal(JSON.stringify(frames).includes("Private control"), false);
    assert.equal(
      JSON.stringify(frames).includes("Résume ce point."),
      item === other,
    );
  }
  assert.deepEqual(asked, ["Résume ce point.\n日本語でお願いします。"]);
  const history = publicRoomHistory(
    [request, assistant, other, assistant].map((item) => ({
      item,
      timestamp: "now",
    })),
  );
  assert.deepEqual(
    history.map((e) => e.item),
    [
      { type: "room_consultation" },
      { type: "room_consultation" },
      other,
      assistant,
    ],
  );
  observer.stop();
});

test("an unrelated native turn stays visible while the room waits, and an unverified answer stays private", async () => {
  const agentId = "concurrent";
  const { host, emit, handlers } = nativeChat(agentId);
  const project = publicRoomStream(agentId);
  const call = conversationHost(host, agentId);
  const reply = call(input, new AbortController().signal);
  await flush();
  const ordinary = { turnId: "ordinary", provider: "mock" };
  const events = [
    {
      ...ordinary,
      type: "timeline",
      item: { type: "user_message", text: "Owner message" },
    },
    { ...ordinary, type: "turn_started" },
    {
      ...ordinary,
      type: "timeline",
      item: { type: "assistant_message", text: "Owner reply" },
    },
    { ...ordinary, type: "turn_completed" },
  ] as const;
  for (const event of events) {
    emit(event);
    assert.deepEqual(project(event), [event]);
  }
  const room = { provider: "mock", turnId: "new" };
  const start = { ...room, type: "turn_started" as const };
  const bad = {
    ...room,
    type: "timeline" as const,
    item: { type: "assistant_message" as const, text: "No prompt, no marker" },
  };
  emit(start);
  project(start);
  emit(bad);
  assert.deepEqual(project(bad), []);
  emit({ ...room, type: "turn_completed" });
  await assert.rejects(reply, /host_reply_unavailable/);
  assert.equal(handlers.size, 0);
});
