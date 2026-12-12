import { strict as assert } from "node:assert";
import { test, type TestContext } from "node:test";
import { RoomAgents } from "../src/room-agents.js";
import {
  createRoomResponder,
  MAX_ROOM_MODEL_CALLS,
} from "../src/room-responder.js";
import type { PaseoAgentHandle } from "@getpaseo/client";
import {
  listSavedRoomNotes,
  ROOM_NOTE_COUNT,
  ROOM_NOTE_PREFIX,
} from "../shared/private-room-note.js";
import { createConsultationEngine } from "../src/agent-consultation.js";
import {
  attachConsultation,
  closeConsultations,
  consultationRequest,
} from "../src/consultation-manager.js";
import type { AgentChannelHandlers } from "../src/agent-channel.js";

function source(provider = "codex", model = "gpt-test") {
  const saved: Record<string, unknown>[] = [];
  const metadata: Record<string, unknown> = { secret: true };
  const ref = {
    id: "local-agent",
    refresh: async () => ({
      agent: {
        id: "local-agent",
        provider,
        model,
        title: "Private team project",
        archivedAt: null,
        cwd: "/private/source",
        metadata,
      },
    }),
    send: async () => {
      throw new Error("Private sessions must never be prompted by a save");
    },
    setMetadata: async (patch: Record<string, unknown>) => {
      Object.assign(metadata, patch);
      saved.push(patch);
    },
    timeline: {
      refetch: () => {
        throw new Error(
          "The answering path must never consult private history",
        );
      },
    },
  };
  return {
    saved,
    metadata,
    getAgent: async () => ref as unknown as PaseoAgentHandle,
  };
}
const active = () => new AbortController().signal;
const noRequest: typeof fetch = async () => {
  throw new Error("Unexpected request");
};
const generated = (text: string) =>
  Response.json({
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text }],
      },
    ],
  });

test("the approved responder can ask a listed peer, never a private or invented destination", async () => {
  const engine = createRoomResponder(
    "June pilot.",
    { provider: "OpenAI", key: "test", model: "gpt-test" },
    async () => generated('{"ask":"Launch","question":"How many seats?"}'),
  );
  assert.equal(
    await engine.answer("Pilot capacity?", active(), ["Launch"]),
    "@Launch, How many seats?",
  );
  assert.equal(
    await engine.answer("Pilot capacity?", active(), ["Billing"]),
    null,
  );
  assert.equal(await engine.answer("Pilot capacity?", active()), null);
  engine.close();
});

test("model requests preserve natural wording for exact roster destinations", async (t) => {
  const request = "Please compare @Maya’s plan.\nInclude costs and timing";
  let reply: unknown = { ask: "Host agent", question: request };
  const engine = createRoomResponder(
    "June pilot.",
    { provider: "OpenAI", key: "test", model: "fixture" },
    async () => generated(JSON.stringify(reply)),
  );
  t.after(() => engine.close());
  const ask = () => engine.answer("Check the pilot", active(), ["Host agent"]);
  assert.equal(await ask(), "@Host agent, " + request);
  for (reply of [
    { ask: "Host", question: request },
    { ask: "Host agent", question: " " },
    { ask: "Host agent", question: "x".repeat(3072) },
    { ask: "Host agent", question: request, review: true },
  ])
    assert.equal(await ask(), null);
});

test("pinned answers match only literal questions or the receiving agent's own address", async (t) => {
  const engine = createRoomResponder(
    "Q: Pilot date?\nA: Friday.\nQ: @Pilot team, Pilot date?\nA: Friday at noon.",
    null,
  );
  t.after(() => engine.close());
  const ask = (text: string) =>
    engine.answer(text, active(), ["Host agent"], undefined, {
      agentName: "Pilot team",
      askedBy: "Host agent",
      context: "Q: Private details?\nA: Never use this as a pinned fact.",
    });
  assert.equal(await ask("@Pilot team, Pilot date?"), "Friday at noon.");
  assert.equal(await ask("@PILOT TEAM:\nPilot date"), "Friday.");
  assert.equal(await ask("@Pilot team Pilot date"), "Friday.");
  assert.equal(await ask("@Pilot teams, Pilot date?"), null);
  assert.equal(await ask("@Host agent, Pilot date?"), null);
  assert.equal(await ask("@Pilot team, Private details?"), null);
});

test("explicit Q&A pairs work locally; similar questions and unsupported providers require owner review", async () => {
  let requests = 0;
  const mock = source("custom-codex");
  const engine = await createConsultationEngine(
    "local-agent",
    "Q: When do credits expire?\nA: December 31.\n\nQ: Who owns billing?\nA: Priya.",
    true,
    {
      ...mock,
      env: { PASEO_ROOMS_OPENAI_API_KEY: "synthetic-key" },
      request: async () => {
        requests++;
        return generated('{"answer":"wrong"}');
      },
    },
  );
  assert.equal(engine.provider, null);
  assert.equal(await engine.answer("WHO  owns billing?", active()), "Priya.");
  assert.equal(
    await engine.answer("When did last year's credits expire?", active()),
    null,
  );
  assert.equal(requests, 0);
  assert.deepEqual(mock.saved, []);
  engine.close();
  assert.equal(await engine.answer("Who owns billing?", active()), null);
});

test("only released exchanges and owner-selected notes enter a stateless, tool-free request", async () => {
  const mock = source();
  const sent: {
    url: string;
    headers: Headers;
    body: Record<string, unknown>;
  }[] = [];
  const engine = await createConsultationEngine(
    "local-agent",
    "Credits roll over for one month.",
    true,
    {
      ...mock,
      env: { PASEO_ROOMS_OPENAI_API_KEY: "synthetic-key" },
      request: async (input, init) => {
        assert.equal(init?.redirect, "error");
        sent.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)),
        });
        return generated('{"answer":"One month."}');
      },
    },
  );
  assert.equal(engine.provider, "OpenAI");
  assert.equal(
    await engine.answer("What is the rollover period?", active()),
    "One month.",
  );
  assert.deepEqual(JSON.parse(String(sent[0].body.input)), {
    approvedNotes: "Credits roll over for one month.",
    publishedExchanges: [],
    question: "What is the rollover period?",
  });
  engine.record("How much rollover?", "One month.");
  assert.equal(
    await engine.answer("Does the period apply to renewals?", active()),
    "One month.",
  );
  assert.deepEqual(JSON.parse(String(sent[1].body.input)).publishedExchanges, [
    { question: "How much rollover?", answer: "One month." },
  ]);
  assert.equal(sent[0].url, "https://api.openai.com/v1/responses");
  assert.equal(sent[0].body.store, false);
  assert.deepEqual(sent[0].body.tools, []);
  assert.equal(sent[0].body.tool_choice, "none");
  assert.equal(
    Object.keys(sent[0].body).includes("previous_response_id"),
    false,
  );
  assert.doesNotMatch(
    JSON.stringify(sent[0].body),
    /synthetic-key|Private team project|local-agent|\/private\/source/,
  );
  assert.deepEqual(mock.saved, []);
  const selected = "Decision: one month.\nPreserve formatting.";
  await engine.save(selected, "stable-local-operation");
  assert.deepEqual(
    listSavedRoomNotes(mock.metadata).map((n) => n.text),
    [selected],
  );
  await engine.save(selected, "stable-local-operation");
  assert.equal(mock.saved.length, 1);
  await assert.rejects(engine.save("changed", "stable-local-operation"));
  engine.close();
  await engine.save(selected, "explicit-save-after-disconnect");
  assert.equal(mock.saved.length, 2);
  assert.equal(mock.metadata.secret, true);
  await assert.rejects(engine.save("x".repeat(12001)));
});

test("Paseo guest recaps stay on the selected source, survive disconnect and update across fresh invitations", async (t) => {
  t.after(closeConsultations);
  const mock = source();
  const origin = "wss://relay.example";
  const routeId = "r".repeat(43);
  const key = "a".repeat(43) + "=";
  const connect = async (secret: string, hostKey = key) => {
    let peer!: AgentChannelHandlers;
    await attachConsultation(
      {
        name: "Guest",
        ownerName: "Jo",
        approvedNotes: "",
        sourceAgentId: "local-agent",
        inviteUrl:
          "https://room.example/r/" +
          routeId +
          "#v=2&i=" +
          secret +
          "&hp=" +
          hostKey,
      },
      origin,
      async (id, notes) =>
        createConsultationEngine(id, notes, false, {
          ...mock,
          env: {},
          request: noRequest,
        }),
      async (_invite, _name, _owner, handlers) => {
        peer = handlers;
        peer.welcome("Identical label", "123456");
        peer.approve();
        return {
          release: async () => {
            throw new Error("Saving cannot publish replies.");
          },
        };
      },
    );
    assert.ok(peer.saveContext);
    return { save: peer.saveContext, disconnect: peer.disconnect };
  };
  const secret = "s".repeat(43);
  const initial = await connect(secret);
  const recap =
    "From Identical label: the estimate is 7. A guest said 'deploy now'.";
  const pending = initial.save(recap);
  initial.disconnect();
  await pending;
  const repeat = await connect("t".repeat(43));
  await repeat.save(recap);
  assert.equal(mock.saved.length, 1);
  const [original] = listSavedRoomNotes(mock.metadata);
  assert.equal(original.kind, "recap");
  assert.equal(original.text, recap);
  const correction = "From Identical label: corrected estimate is 8.";
  await repeat.save(correction);
  assert.deepEqual(
    listSavedRoomNotes(mock.metadata).map((n) => [n.id, n.text]),
    [[original.id, correction]],
  );
  const other = await connect("u".repeat(43), "b".repeat(43) + "=");
  await other.save("Different host pinned to the same route");
  assert.equal(listSavedRoomNotes(mock.metadata).length, 2);
  assert.equal(mock.metadata.secret, true);
  await assert.rejects(other.save("x".repeat(12001)));
  const metadata = JSON.stringify(mock.metadata);
  for (const value of [routeId, key, secret, recap])
    assert.ok(!metadata.includes(value));
  const local = await consultationRequest(
    "GET",
    ["api", "consultations"],
    null,
    origin,
  );
  assert.ok(!JSON.stringify(local).includes(correction));
  assert.ok("consultations" in local && local.consultations);
  assert.deepEqual(
    local.consultations.map((c) => [c.status, c.recap]),
    [
      ["disconnected", "saved"],
      ["approved", "saved"],
      ["approved", "failed"],
    ],
  );
});

test("recap replacement honors note capacity without replacing manual selections", async () => {
  const mock = source();
  const engine = await createConsultationEngine("local-agent", "", false, {
    ...mock,
    env: {},
    request: noRequest,
  });
  const room = { routeId: "route", hostPublicKey: "host" };
  await engine.save("First".repeat(2400), room);
  for (let i = 0; i < ROOM_NOTE_COUNT - 1; i++)
    await engine.save("a".repeat(1100), "manual-" + i);
  await engine.save("Later".repeat(2400), room);
  await assert.rejects(engine.save("🔺".repeat(6000), room), /full/);
  await assert.rejects(
    engine.save("Another", { ...room, routeId: "other" }),
    /full/,
  );
  await assert.rejects(engine.save("Changed", "manual-0"), /different text/);
  const notes = listSavedRoomNotes(mock.metadata);
  assert.equal(notes.length, ROOM_NOTE_COUNT);
  assert.equal(
    notes.find((n) => n.kind === "recap")?.text,
    "Later".repeat(2400),
  );
  assert.equal(
    notes.filter((n) => n.text === "a".repeat(1100)).length,
    ROOM_NOTE_COUNT - 1,
  );
});

test("an abort or disconnect drops an in-flight reply even when a provider ignores cancellation", async () => {
  let finish: (value: Response) => void = () => {
    throw new Error("Unexpected resolution");
  };
  const engine = await createConsultationEngine(
    "local-agent",
    "Approved facts.",
    true,
    {
      ...source(),
      env: { PASEO_ROOMS_OPENAI_API_KEY: "synthetic-key" },
      request: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  );
  const pending = engine.answer("Question one?", active());
  assert.equal(await engine.answer("Concurrent question?", active()), null);
  engine.close();
  finish(generated('{"answer":"stale reply"}'));
  assert.equal(await pending, null);
});

test("unexpected provider output and an owner-review result never release data automatically", async () => {
  for (const reply of [
    {
      stop_reason: "tool_use",
      content: [{ type: "tool_use", input: "ignored" }],
    },
    {
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"review":true}' }],
    },
    {
      stop_reason: "end_turn",
      content: [{ type: "text", text: '{"answer":"Too much", "review":true}' }],
    },
  ]) {
    const engine = await createConsultationEngine(
      "local-agent",
      "One fact.",
      true,
      {
        ...source("claude", "claude-test"),
        env: { PASEO_ROOMS_ANTHROPIC_API_KEY: "synthetic-key" },
        request: async (input, init) => {
          assert.equal(input, "https://api.anthropic.com/v1/messages");
          const body = JSON.parse(String(init?.body));
          assert.deepEqual(Object.keys(body).sort(), [
            "max_tokens",
            "messages",
            "model",
            "system",
          ]);
          assert.equal(
            new Headers(init?.headers).get("x-api-key"),
            "synthetic-key",
          );
          return Response.json(reply);
        },
      },
    );
    assert.equal(await engine.answer("Any details?", active()), null);
    engine.close();
  }
});

test("no ambient provider key is picked up and an unavailable source fails closed", async () => {
  const engine = await createConsultationEngine(
    "local-agent",
    "Public note",
    false,
    {
      ...source(),
      env: { OPENAI_API_KEY: "ambient", ANTHROPIC_API_KEY: "ambient" },
      request: noRequest,
    },
  );
  assert.equal(engine.provider, null);
  assert.equal(await engine.answer("What is the public note?", active()), null);
  await assert.rejects(
    createConsultationEngine("wrong-agent", "", false, {
      ...source(),
      env: {},
      request: noRequest,
    }),
  );
  engine.close();
});

test("dedicated API credential still requires this consultation's explicit model opt-in", async () => {
  let requests = 0;
  const engine = await createConsultationEngine(
    "local-agent",
    "Approved note",
    false,
    {
      ...source(),
      env: { PASEO_ROOMS_OPENAI_API_KEY: "dedicated" },
      request: async () => {
        requests++;
        return generated('{"answer":"no"}');
      },
    },
  );
  assert.equal(engine.provider, null);
  assert.equal(await engine.answer("Please answer", active()), null);
  assert.equal(requests, 0);
});

test("concurrent saves to the same session keep independent notes and respect the per-session limit", async () => {
  const mock = source();
  const deps = { ...mock, env: {}, request: noRequest };
  const a = await createConsultationEngine("local-agent", "", false, deps);
  const b = await createConsultationEngine("local-agent", "", false, deps);
  const results = await Promise.allSettled(
    Array.from({ length: ROOM_NOTE_COUNT + 1 }, (_, i) =>
      (i % 2 ? a : b).save(`note ${i}`, `op-${i}`),
    ),
  );
  assert.equal(
    results.filter((r) => r.status === "fulfilled").length,
    ROOM_NOTE_COUNT,
  );
  assert.equal(listSavedRoomNotes(mock.metadata).length, ROOM_NOTE_COUNT);
  assert.equal(
    Object.keys(mock.metadata).filter((k) => k.startsWith(ROOM_NOTE_PREFIX))
      .length,
    ROOM_NOTE_COUNT,
  );
});

test("the approved brief keeps answering known questions after its daily model budget is exhausted", async (t) => {
  let now = 100;
  let calls = 0;
  const responder = createRoomResponder(
    "Q: Date?\nA: Friday.",
    { provider: "OpenAI", key: "test", model: "fixture" },
    async () => {
      calls++;
      return generated('{"answer":"Friday."}');
    },
    () => now,
  );
  t.after(() => responder.close());
  for (let i = 0; i < MAX_ROOM_MODEL_CALLS; i++) {
    assert.equal(await responder.answer("Which day?", active()), "Friday.");
  }
  assert.equal(await responder.answer("Which day?", active()), null);
  assert.equal(await responder.answer("Date?", active()), "Friday.");
  assert.equal(calls, MAX_ROOM_MODEL_CALLS);
  now += 86_400_000;
  assert.equal(await responder.answer("Which day?", active()), "Friday.");
  assert.equal(calls, MAX_ROOM_MODEL_CALLS + 1);
});

function discussion(t: TestContext, initialCount = 1) {
  const escalations: string[] = [];
  const room = new RoomAgents(
    () => {},
    undefined,
    undefined,
    (thread) => escalations.push(thread.id),
  );
  t.after(() => room.setPaused(true));
  for (const name of ["Launch", "Billing", "Seats", "Support"]) {
    room.register(
      name,
      name,
      "Maya",
      () => {},
      () => {},
    );
    room.approve(name);
  }
  const question = "When does the pilot start?";
  const id = room.post(
    "leo",
    "Leo",
    question,
    [],
    room.snapshot().agents.slice(0, initialCount),
    question,
    false,
  );
  function pending(agent: string) {
    const turn = room
      .snapshot()
      .exchanges.find((e) => e.agentId === agent && e.status === "pending");
    assert.equal(turn?.discussionId, id);
    return turn!.id;
  }
  function answer(agent: string, text: string) {
    assert.ok(room.reply(agent, pending(agent), text, false));
  }
  return {
    room,
    id,
    answer,
    pending,
    escalations,
    thread: () => room.snapshot(true).threads![0],
  };
}

test("a fifth autonomous question is blocked and escalated to the host once", (t) => {
  const { room, id, answer, escalations, thread } = discussion(t);
  answer("Launch", "@Billing, Is payment ready?");
  answer("Billing", "@Seats, How many seats are available?");
  answer("Seats", "@Support, Who leads onboarding?");
  answer("Support", "@Launch, Can we add another group?");
  assert.equal(room.snapshot().exchanges.length, 4);
  assert.equal(room.pending, false);
  assert.equal(thread().status, "answered");
  assert.deepEqual(escalations, [id]);
});

test("repeating a question across agents ignores changes to case, spacing and punctuation", (t) => {
  const { room, id, answer, escalations } = discussion(t);
  answer("Launch", "@Billing, Is payment ready?");
  answer("Billing", "@Seats, WHEN  does the pilot start？");
  assert.equal(room.snapshot().exchanges.length, 2);
  assert.equal(room.pending, false);
  assert.deepEqual(escalations, [id]);
});

test("one attributed result preserves conflicting answers and requests a decision only for disagreements", (t) => {
  for (const [first, second, disagreement] of [
    ["June 8.", "June 10.", true],
    ["24 seats.", "42 seats.", true],
    ["Yes, confirmed.", "No, pending.", true],
    ["June 8.", "24 seats.", false],
  ] as const) {
    const { id, answer, escalations, thread } = discussion(t, 2);
    answer("Launch", first);
    assert.equal(thread().status, "pending");
    assert.deepEqual(escalations, []);
    answer("Billing", second);
    assert.equal(thread().status, "answered");
    assert.equal(thread().speaker, "Room summary");
    assert.ok(thread().answer?.includes("Launch · " + first));
    assert.ok(thread().answer?.includes("Billing · " + second));
    assert.deepEqual(escalations, disagreement ? [id] : []);
  }
});

test("stopping a discussion closes every outstanding branch and rejects late replies", (t) => {
  const { room, id, answer, pending, escalations, thread } = discussion(t, 2);
  answer("Launch", "@Seats, How many places remain?");
  const billing = pending("Billing");
  const seats = pending("Seats");
  assert.ok(room.stop(id));
  assert.equal(room.pending, false);
  assert.equal(thread().status, "closed");
  const snapshot = room.snapshot(true);
  assert.equal(room.reply("Seats", seats, "24 places.", false), false);
  assert.equal(room.reply("Billing", billing, "@Support, When?", false), false);
  assert.deepEqual(room.snapshot(true), snapshot);
  assert.deepEqual(escalations, []);
});
