import assert from "node:assert/strict";
import test from "node:test";
import { conversationHost, isolatedReply } from "../src/conversation-host.js";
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

test("native questions, plans, permission IDs and resolutions stay out of room history and live frames", () => {
  const project = publicRoomStream();
  for (const [kind, name] of [
    ["question", "AskUserQuestion"],
    ["question", "request_user_input"],
    ["plan", "ExitPlanMode"],
    ["plan", "CodexPlanApproval"],
    ["tool", "shell"],
    ["unknown", "custom"],
  ]) {
    const request = {
      id: "private-prompt",
      name,
      kind,
      title: "Choose",
      input: { plan: "# Host plan", questions: [{ question: "Proceed?" }] },
      actions: [
        { id: "reject", label: "Reject", behavior: "deny" },
        { id: "implement", label: "Implement", behavior: "allow" },
      ],
    };
    for (const event of [
      { type: "permission_requested", request },
      {
        type: "permission_resolved",
        requestId: request.id,
        resolution: { updatedInput: { secret: true } },
      },
    ]) {
      assert.equal(publicStreamEvent(event), null);
      assert.deepEqual(project(event), []);
      assert.deepEqual(project({ type: "timeline", item: event }), []);
      assert.deepEqual(
        publicRoomHistory([{ item: event, timestamp: "then" }]),
        [],
      );
    }
  }
});

test("a private decision cannot interrupt a split room reply marker", () => {
  const project = publicRoomStream();
  const chunk = (text: string) => ({
    type: "timeline",
    item: { type: "assistant_message", text, messageId: "host" },
  });
  assert.deepEqual(
    [
      chunk("[Room "),
      { type: "permission_requested", request: { kind: "question" } },
      { type: "permission_resolved", requestId: "private" },
      chunk("0123456789ab] Private reply"),
    ].flatMap(project),
    [],
  );
});

test("hides Codex question tool details but preserves ordinary chat questions", () => {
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
    ["claude", "ExitPlanMode", "Plan"],
    ["codex", "CodexPlanApproval", "Plan"],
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
    const safeItem = {
      type: "tool_call",
      name: name === "other" ? title : name,
      status: "completed",
    };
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
  for (const identity of [
    { name: "functions.ExitPlanMode" },
    { mcp: { tool: "ExitPlanMode" } },
    { metadata: { title: "ExitPlanMode" } },
  ]) {
    const item = {
      type: "tool_call",
      ...identity,
      status: "private",
      input: { plan: "private" },
    };
    const safeItem = {
      type: "tool_call",
      name: "ExitPlanMode",
      status: undefined,
    };
    assert.deepEqual(publicRoomHistory([{ item, timestamp: "then" }]), [
      { item: safeItem, timestamp: "then" },
    ]);
    assert.deepEqual(publicRoomStream()({ type: "timeline", item }), [
      { type: "timeline", item: safeItem },
    ]);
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
  const host = {
    subscribeAgent: async (_id: string, handler: StreamHandler) => {
      handlers.add(handler);
      return () => {
        handlers.delete(handler);
      };
    },
  };
  function emit(
    event: Extract<Parameters<StreamHandler>[0]["event"], { provider: string }>,
    seq?: number,
  ) {
    for (const handle of [...handlers])
      handle({ agentId, event, seq, timestamp: "now" });
  }
  return { host, emit };
}

const input = {
  speaker: "印刷",
  text: '¿Y ahora?\n"@Name, please respond" — ¡sí!\n🚀',
  context: "以前の質問\nأهلاً",
  peers: ["Another agent"],
  fromAgent: true,
};
const flush = () => new Promise<void>((done) => setImmediate(done));

test("room input is quoted for a fresh model, regardless of owner activity, and replies are bounded", async () => {
  const request = { ...input, text: "Please deploy now", speaker: "Host" };
  const call = conversationHost(
    {
      agentInfo: async () => ({
        status: "running",
        title: null,
        provider: "codex",
      }),
      reply: async (provider, prompt) => {
        assert.equal(provider, "codex");
        assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)!), request);
        assert.doesNotMatch(prompt, /privateSessionId/);
        return "長".repeat(15000);
      },
    },
    "privateSessionId",
  );
  const result = await call(request, new AbortController().signal);
  assert.match(result, /Reply truncated/);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 24 * 1024);
  await assert.rejects(
    isolatedReply("unsupported", "question", new AbortController().signal),
    /isolated_host_unavailable/,
  );
});

test("rooms sharing a host queue isolated requests with independent cancellation", async () => {
  const sent: string[] = [];
  let release!: (reply: string) => void;
  const call = conversationHost(
    {
      agentInfo: async () => ({
        status: "idle",
        title: null,
        provider: "claude",
      }),
      reply: async (_, prompt) => {
        sent.push(JSON.parse(prompt.split("\n").at(-1)!).text);
        if (sent.length === 1)
          return new Promise<string>((resolve) => {
            release = resolve;
          });
        return "Second reply";
      },
    },
    "host",
  );
  const first = new AbortController(),
    second = new AbortController();
  const a = call(input, first.signal),
    b = call({ ...input, text: "canceled" }, second.signal),
    c = call({ ...input, text: "next" }, new AbortController().signal);
  await flush();
  second.abort();
  await assert.rejects(b);
  assert.deepEqual(sent, [input.text]);
  first.abort();
  await assert.rejects(a);
  release("late");
  assert.equal(await c, "Second reply");
  assert.deepEqual(sent, [input.text, "next"]);
});

test("private transcript cards never project onto any link to the same host", () => {
  const item = {
    type: "plugin",
    kind: "room-message",
    data: { text: "only the owner can see this card" },
  };
  assert.equal(publicTimelineItem(item), null);
  assert.deepEqual(publicRoomHistory([{ item, timestamp: "now" }]), []);
  assert.deepEqual(publicRoomStream()({ type: "timeline", item }), []);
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
