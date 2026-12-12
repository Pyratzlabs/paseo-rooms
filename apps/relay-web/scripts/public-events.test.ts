import assert from "node:assert/strict";
import test from "node:test";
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
