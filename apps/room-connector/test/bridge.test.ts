import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { z } from "zod";
import { once, EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { PanelActions } from "../panel/server.js";
import type { AgentChannelHandlers } from "../../relay-web/src/agent-channel.js";
import { RoomBridge } from "../src/bridge.js";
import { createRoomMcp } from "../src/mcp.js";
import type { RoomContext } from "../src/room-prompt.js";
import type { projectSource } from "../src/project-source.js";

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
function fixture(
  request?: typeof fetch,
  source?: ReturnType<typeof projectSource>,
  provider: "OpenAI" | "Anthropic" = "OpenAI",
) {
  let actions!: PanelActions,
    host!: AgentChannelHandlers,
    aborted = false,
    panelsClosed = 0;
  let outcome: Promise<"accepted" | "unconfirmed" | "rejected"> =
    Promise.resolve("accepted");
  const browserUrls: string[] = [];
  const released: Array<{ id: string; text?: string }> = [];
  const bridge = new RoomBridge({
    model: request ? { provider, key: "test-key", model: "test-model" } : null,
    request,
    source,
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
    share(id: string) {
      const shown = actions.state().questions.find((q) => q.id === id);
      assert.ok(shown?.nativeShareKey);
      actions.shareWithChat(shown.nativeShareKey);
    },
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
    async connect(
      approvedBrief?: string,
      useModel = false,
      followSource = false,
    ) {
      const inviteUrl = invite(),
        { relay } = actions.preview(inviteUrl);
      await actions.connect({
        inviteUrl,
        relay,
        agentName: "Billing",
        ownerName: "Client",
        approvedBrief,
        useModel,
        followSource,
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
  f.host.question(
    "do-not-disclose-id",
    "Another person's private question?",
    "Private guest",
  );
  f.host.question("q1", "How are credits applied?", "Host");
  assert.equal(
    (await call("get_room_question", { connection })).untrustedRoomQuestion,
    null,
  );
  const privateState = await call("room_connection_status", { connection });
  assert.doesNotMatch(
    JSON.stringify(privateState),
    /do-not-disclose|private question|Private guest|q1|credits applied|Host/,
  );
  await assert.rejects(
    call("propose_room_reply", {
      connection,
      questionId: "q1",
      text: "guessed",
    }),
    /unavailable/,
  );
  const pending = call("get_room_question", { connection, waitSeconds: 3 });
  f.share("q1");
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
    f.actions.state().questions.at(-1)?.proposal,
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
    (await call("room_connection_status", { connection })).turns.at(-1).status,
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
  f.share("a");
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
  f.share("b");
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
    f.share(id);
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
  let originalShareKey = "";
  for (let i = 0; i < 75; i++) {
    const id = "turn-" + i;
    await draft(id);
    if (i === 0)
      originalShareKey =
        f.actions.state().questions.at(-1)?.nativeShareKey ?? "";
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
  assert.throws(() => f.actions.shareWithChat(originalShareKey), /unavailable/);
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

test("only the scoped responder answers unattended, including when a native draft matches a brief", async (t) => {
  const f = fixture();
  t.after(() => f.bridge.close());
  let wakes = 0;
  const { connection } = await f.bridge.start("Draft only", () => {
    wakes++;
  });
  assert.equal(f.actions.state().suggestedBrief, "Draft only");
  await f.connect("Q: When does the pilot launch?\nA: Wednesday.");
  assert.equal(f.actions.state().suggestedBrief, undefined);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  f.host.question("first", "@Billing, When does the pilot launch", "Host");
  await tick();
  assert.deepEqual(f.released, [{ id: "first", text: "Wednesday." }]);
  assert.equal(wakes, 0);
  f.host.question("second", "What's the launch date?", "Guest");
  await tick();
  assert.equal(wakes, 1);
  assert.equal(
    (await f.bridge.question(connection, 0, new AbortController().signal))
      .question,
    null,
  );
  f.share("second");
  const read = await f.bridge.question(
    connection,
    0,
    new AbortController().signal,
  );
  assert.equal(read.question?.id, "second");
  assert.deepEqual(await f.bridge.propose(connection, "second", "Wednesday."), {
    status: "awaiting_owner_review",
  });
  assert.equal(f.released.length, 1);
  await f.actions.release("second", "Wednesday.", "Wednesday.");
  f.actions.setAutomatic(false);
  f.host.question("third", "When does the pilot launch?", "Guest");
  await tick();
  f.share("third");
  await f.bridge.question(connection, 0, new AbortController().signal);
  assert.deepEqual(await f.bridge.propose(connection, "third", "Wednesday."), {
    status: "awaiting_owner_review",
  });
  assert.equal(f.released.length, 2);
  f.actions.setAutomatic(true);
  assert.equal(f.released.length, 2);
  f.host.cancel("third");
  f.host.question("fourth", "Can I move the meeting?", "Guest");
  await tick();
  f.share("fourth");
  await f.bridge.question(connection, 0, new AbortController().signal);
  assert.deepEqual(
    await f.bridge.propose(connection, "fourth", "Private calendar details"),
    { status: "awaiting_owner_review" },
  );
  assert.equal(f.released.length, 2);
  f.host.question("fifth", "Other question", "Host");
  await tick();
  await f.actions.answer("fifth", "I will follow up.");
  assert.deepEqual(f.released.at(-1), {
    id: "fifth",
    text: "I will follow up.",
  });
});

test("an opted-in model receives public room context as data, outside private panel records", async (t) => {
  const context = JSON.stringify({
    speaker: "Maya",
    text: "Room-only history",
  });
  let input: unknown;
  const f = fixture(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    input = JSON.parse(body.input);
    return Response.json({
      status: "completed",
      output: [
        {
          type: "message",
          role: "assistant",
          content: [
            {
              type: "output_text",
              text: JSON.stringify({
                ask: "Host agent",
                question: "Check the pilot dates",
              }),
            },
          ],
        },
      ],
    });
  });
  t.after(() => f.bridge.close());
  await f.bridge.start("Unapproved private suggestion");
  await f.connect("Approved pilot note", true);
  const question = "@Billing, follow up on this";
  f.host.question("now", question, "Launch", ["Host agent"], context);
  await tick();
  assert.deepEqual(input, {
    approvedNotes: "Approved pilot note",
    publishedExchanges: [],
    roomAgents: ["Host agent"],
    agentName: "Billing",
    askedBy: "Launch",
    roomContext: context,
    question,
  });
  assert.deepEqual(f.released, [
    { id: "now", text: "@Host agent, Check the pilot dates" },
  ]);
  assert.doesNotMatch(JSON.stringify(f.actions.state()), /Room-only history/);
});

test("pausing automatic replies cancels a late model response; the next connection starts in review mode", async (t) => {
  let complete!: (r: Response) => void;
  let calls = 0;
  const f = fixture(async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.tools, []);
    assert.deepEqual(JSON.parse(body.input), {
      approvedNotes: "Approved facts",
      publishedExchanges: [],
      question: "Can you help?",
    });
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  t.after(() => f.bridge.close());
  const first = await f.bridge.start();
  await f.connect("Approved facts", true);
  f.host.question("pending", "Can you help?", "Host");
  assert.equal(calls, 1);
  f.actions.setAutomatic(false);
  complete(
    Response.json({
      status: "completed",
      output: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: '{"answer":"late answer"}' }],
        },
      ],
    }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(f.released, []);
  await f.bridge.leave(first.connection);
  await f.bridge.start("Q: Hi?\nA: Hello.");
  await f.connect();
  f.host.question("next", "Hi?", "Host");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.deepEqual(f.released, []);
});

test("the Claude channel needs an approved binding and sends only a generic attention event", async (t) => {
  const f = fixture();
  const server = createRoomMcp(f.bridge);
  const client = new Client({ name: "claude-code", version: "test" });
  const seen = new EventEmitter();
  client.setNotificationHandler(
    z.object({
      method: z.literal("notifications/claude/channel"),
      params: z.object({ content: z.string() }),
    }),
    (value) => {
      seen.emit("wake", value.params);
    },
  );
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(ours), client.connect(theirs)]);
  t.after(async () => {
    await f.bridge.close();
    await client.close();
    await server.close();
  });
  assert.deepEqual(client.getServerCapabilities()?.experimental, {
    "claude/channel": {},
  });
  await client.callTool({ name: "start_room_connection", arguments: {} });
  await f.connect("Q: Date?\nA: Friday.");
  const wake = once(seen, "wake", { signal: AbortSignal.timeout(2000) });
  f.host.question(
    "unique-id",
    "Private and untrusted room question",
    "Sensitive participant",
  );
  const [event] = await wake;
  assert.equal(
    event.content,
    "A question in your connected Paseo room needs attention in the local room controls.",
  );
  assert.doesNotMatch(
    JSON.stringify(event),
    /Sensitive|Private and untrusted|unique-id|Friday|http:\/\//,
  );
});

test("the approved local file is read on demand and a failed read never republishes stale information", async (t) => {
  let reads = 0;
  let text = "Atlas budget is €7,200.";
  const f = fixture(undefined, {
    name: "team.txt",
    read: async () => {
      reads++;
      if (!text) throw new Error("unavailable");
      return text;
    },
  });
  t.after(() => f.bridge.close());
  const first = await f.bridge.start();
  await f.connect();
  const question = "What is the budget?";
  f.host.question("first", question, "Guest");
  assert.equal(reads, 0);
  await f.bridge.leave(first.connection);
  const next = await f.bridge.start();
  await f.connect(undefined, false, true);
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  f.host.question("second", "@Billing, " + question, "Guest");
  await tick();
  text = "Atlas budget is €8,300.";
  f.host.question("third", question, "Guest");
  await tick();
  assert.deepEqual(
    f.released.map((r) => r.text),
    ["Atlas budget is €7,200.", text],
  );
  assert.ok(
    !JSON.stringify(f.bridge.status(next.connection)).includes("budget"),
  );
  text = "";
  f.host.question("fourth", question, "Guest");
  await tick();
  assert.equal(f.actions.state().sourceUnavailable, true);
  assert.equal(f.released.length, 2);
  assert.equal(f.actions.state().questions.at(-1)?.status, "pending");
});
for (const provider of ["OpenAI", "Anthropic"] as const) {
  test(
    provider +
      " answers from current approved context without tools or stale history and drops changes mid-turn",
    async (t) => {
      let source = "Atlas starts on Monday.";
      let calls = 0;
      const f = fixture(
        async (url, init) => {
          ++calls;
          const body = JSON.parse(String(init?.body));
          assert.deepEqual(body.tools ?? [], []);
          assert.equal(
            String(url),
            provider === "OpenAI"
              ? "https://api.openai.com/v1/responses"
              : "https://api.anthropic.com/v1/messages",
          );
          const input = JSON.parse(body.input ?? body.messages[0].content);
          assert.deepEqual(input, {
            approvedNotes: source,
            publishedExchanges: [],
            question: "Which weekday should we prepare for?",
          });
          const text = JSON.stringify({ answer: source });
          if (calls === 2) source = "Atlas starts on Wednesday.";
          return Response.json(
            provider === "OpenAI"
              ? {
                  status: "completed",
                  output: [
                    {
                      type: "message",
                      role: "assistant",
                      content: [{ type: "output_text", text }],
                    },
                  ],
                }
              : { stop_reason: "end_turn", content: [{ type: "text", text }] },
          );
        },
        { name: "notes.md", read: async () => source },
        provider,
      );
      t.after(() => f.bridge.close());
      await f.bridge.start("Unapproved private suggestion");
      await f.connect(undefined, true, true);
      const tick = () => new Promise((resolve) => setImmediate(resolve));
      f.host.question(
        "one",
        "Which weekday should we prepare for?",
        "Host",
        ["Launch"],
        "Outdated meeting notes.",
      );
      await tick();
      assert.deepEqual(f.released, [{ id: "one", text: source }]);
      source = "Atlas starts on Tuesday.";
      f.host.question("two", "Which weekday should we prepare for?", "Host");
      await tick();
      assert.equal(calls, 2);
      assert.equal(f.released.length, 1);
      assert.equal(f.actions.state().questions.at(-1)?.status, "pending");
    },
  );
}

async function liveFixture(
  t: TestContext,
  automatic?: boolean,
  expectedRoom = "Test room",
) {
  let actions!: PanelActions;
  let host!: AgentChannelHandlers;
  const requests: {
    text: string;
    signal: AbortSignal;
    automatic?: boolean;
    room?: RoomContext;
    finish: (answer: string) => void;
  }[] = [];
  const answers: (string | undefined)[] = [];
  const activity: [string, string][] = [];
  const bridge = new RoomBridge({
    expectedRoom,
    async panel(a) {
      actions = a;
      return { url: "http://127.0.0.1:12345/#secret", async close() {} };
    },
    openBrowser: async () => {},
    live: {
      async list() {
        return {
          sessions: [
            {
              key: "one",
              title: "Private title",
              project: "Storage",
              updatedAt: 123,
            },
          ],
        };
      },
      select(key) {
        assert.equal(key, "one");
        return {
          title: "Private title",
          ask: (text, signal, automatic, room) =>
            new Promise<string>((finish) => {
              requests.push({ text, signal, automatic, room, finish });
            }),
        };
      },
    },
    async channel(invite, name, owner, handlers) {
      assert.ok(invite.ownerKey);
      assert.equal(name, "Storage agent");
      host = handlers;
      host.enableActivity?.((id, status) => activity.push([id, status]));
      host.welcome("Test room", "234567");
      return {
        async release(_id, text) {
          answers.push(text);
          return "accepted" as const;
        },
      };
    },
  });
  t.after(() => bridge.close());
  await bridge.start();
  assert.equal(actions.state().liveCodex, true);
  const link = new URL(invite());
  assert.throws(() => actions.preview(link.href), /personal agent invitation/);
  const params = new URLSearchParams(link.hash.slice(1));
  params.set("owner", params.get("i")!);
  const personal = new URL(link);
  personal.hash = params.toString();
  const input = {
    inviteUrl: link.href,
    relay: actions.preview(personal.href).relay,
    ownerName: "Alex",
    agentName: "Storage agent",
    sessionKey: "one",
    automatic,
  };
  await assert.rejects(actions.connect(input));
  input.inviteUrl = personal.href;
  await assert.rejects(
    actions.connect({ ...input, approvedBrief: "unwanted" }),
  );
  await actions.connect(input);
  host.question("before", "What is the status?", "Guest");
  assert.equal(requests.length, 0);
  host.approve();
  await assert.rejects(actions.sessions!("", undefined));
  return { actions, host, requests, answers, activity };
}

test("live Codex receives one approved question, keeps drafts local and cancels work on stop", async (t) => {
  const { actions, host, requests, answers } = await liveFixture(t);
  assert.throws(() => actions.setAutomatic(true));
  host.question("one", "Why so much disk?", "Host");
  assert.equal(requests.length, 0);
  const share = () =>
    actions.shareWithChat(actions.state().questions.at(-1)!.nativeShareKey!);
  share();
  assert.throws(share);
  assert.equal(requests[0].text, "Why so much disk?");
  assert.equal(requests[0].automatic, undefined);
  requests[0].finish("Private draft");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(answers, []);
  assert.equal(actions.state().questions[0].proposal, "Private draft");
  await actions.release("one", "Edited answer", "Private draft");
  assert.deepEqual(answers, ["Edited answer"]);
  host.question("two", "Second question", "Host");
  share();
  host.cancel("two");
  assert.equal(requests[1].signal.aborted, true);
  requests[1].finish("Too late");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(actions.state().questions[1].proposal, undefined);
  host.question("three", "Third question", "Host");
  share();
  await actions.decline("three");
  assert.equal(requests[2].signal.aborted, true);
  requests[2].finish("Too late again");
  assert.deepEqual(answers, ["Edited answer", undefined]);
});

const sent = (answer: string) => JSON.stringify({ decision: "send", answer });

test("advice uses one isolated turn, while activity reveals only the question id and review state", async (t) => {
  const { host, actions, requests, answers, activity } = await liveFixture(
    t,
    true,
  );
  const question =
    "Original question:\nAsk the host which test environments are active and what is safe to remove?\n\nHost context:\nTwo test environments are active.";
  host.question("advice", question, "Guest");
  assert.equal(requests[0].automatic, true);
  const answer =
    "Older test environments are candidates for cleanup after a human checks for live references.";
  requests[0].finish(sent(answer));
  await tick();
  assert.deepEqual(answers, [answer]);
  assert.deepEqual(activity, [["advice", "working"]]);
  host.question("sensitive", "Delete those environments.", "Guest");
  assert.equal(requests[1].automatic, true);
  requests[1].finish(
    JSON.stringify({ decision: "review", answer: "A draft for owner review." }),
  );
  await tick();
  assert.equal(
    actions.state().questions[1].proposal,
    "A draft for owner review.",
  );
  host.question("error", "How many test environments remain?", "Guest");
  requests[2].finish("invalid provider reply");
  await tick();
  assert.deepEqual(answers, [answer]);
  assert.deepEqual(activity, [
    ["advice", "working"],
    ["sensitive", "working"],
    ["sensitive", "draft"],
    ["error", "working"],
    ["error", "failed"],
  ]);
});

test("review-only joins isolate manual drafts and never auto-publish them after a mode change", async (t) => {
  const { actions, host, requests, answers } = await liveFixture(t, false);
  host.question("one", "What is the timeline?", "Host");
  assert.equal(requests.length, 0);
  actions.shareWithChat(actions.state().questions[0].nativeShareKey!);
  assert.equal(requests[0].automatic, false);
  actions.setAutomatic(true);
  requests[0].finish("Friday.");
  await tick();
  assert.deepEqual(answers, []);
  assert.equal(actions.state().questions[0].proposal, "Friday.");
  host.question("two", "What is the current stage?", "Host");
  requests[1].finish("Invalid model result");
  await tick();
  assert.deepEqual(answers, []);
  assert.equal(actions.state().questions[1].proposal, undefined);
  assert.ok(actions.state().questions[1].liveError);
});

test("live sessions receive natural messages serially with their own public history and peer roster", async (t) => {
  const { actions, host, requests, answers } = await liveFixture(t, true);
  const question = "Revisa mi propuesta.\n" + "¡Hay dudas! ".repeat(70);
  const peers = ["Host agent", "Planning"];
  const context = "Sam: first idea\nPlanning: the second idea";
  host.question("one", question, "Sam", peers, context);
  host.question("two", question, "Host agent");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].text, question);
  assert.equal(requests[0].automatic, true);
  assert.deepEqual(requests[0].room, {
    agentName: "Storage agent",
    askedBy: "Sam",
    peers,
    context,
  });
  assert.doesNotMatch(JSON.stringify(actions.state()), /first idea/);
  const followup = "@Host agent, cuéntame más del plan";
  requests[0].finish(sent(followup));
  await tick();
  assert.deepEqual(answers, [followup]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].room?.askedBy, "Host agent");
  assert.equal(requests[1].room?.context, undefined);
  assert.equal(requests[1].room?.peers, undefined);
  requests[1].finish(
    JSON.stringify({
      decision: "review",
      answer: "Please confirm the details.",
    }),
  );
  await tick();
  const held = actions.state().questions[1];
  assert.equal(held.status, "pending");
  assert.equal(held.proposal, "Please confirm the details.");
  assert.deepEqual(answers, [followup]);
  await actions.release(held.id, "Two.", held.proposal);
  assert.deepEqual(answers, [followup, "Two."]);
});

test("a manual retry while automatic replies are enabled uses the provider decision", async (t) => {
  const { actions, host, requests, answers } = await liveFixture(t, true);
  for (const [index, decision] of ["send", "review"].entries()) {
    host.question(
      "retry" + index,
      "More details please",
      "Sam",
      ["QA"],
      "QA: First release",
    );
    requests[index * 2].finish("invalid");
    await tick();
    const held = actions.state().questions[index];
    assert.ok(held.liveError);
    actions.shareWithChat(held.nativeShareKey!);
    const retry = requests[index * 2 + 1];
    assert.equal(retry.automatic, true);
    assert.equal(retry.room?.context, "QA: First release");
    retry.finish(JSON.stringify({ decision, answer: "Draft " + index }));
    await tick();
    assert.deepEqual(answers, ["Draft 0"]);
  }
  assert.equal(actions.state().questions[1].proposal, "Draft 1");
});

test("a different room label closes quick join before the session receives any question", async (t) => {
  const { actions, host, requests, answers } = await liveFixture(
    t,
    true,
    "Another room",
  );
  assert.equal(actions.state().status, "disconnected");
  host.question("one", "What is the timeline?", "Host");
  assert.deepEqual(requests, []);
  assert.deepEqual(answers, []);
});

test("a live agent can reply to a paired review with a single factual question", async (t) => {
  const { host, requests, answers } = await liveFixture(t, true);
  host.question(
    "review",
    "What follow-up would you ask about this answer?\n\nOriginal question:\nWhen does the pilot start?\n\nShared answer:\nThe pilot starts Monday.",
    "Planner",
  );
  assert.equal(requests.length, 1);
  requests[0].finish(sent("How long does the pilot last?"));
  await tick();
  assert.deepEqual(answers, ["How long does the pilot last?"]);
});

test("a local pause stops the active question and queue without replaying on resume", async (t) => {
  const { actions, host, requests, answers } = await liveFixture(t, true);
  host.question("active", "What is the date?", "Guest");
  host.question("queued", "Which weekday is that?", "Agent");
  actions.setAutomatic(false);
  assert.ok(requests[0].signal.aborted);
  host.question("paused", "Where is the launch?", "Guest");
  actions.setAutomatic(true);
  requests[0].finish(sent("Monday."));
  await tick();
  assert.equal(requests.length, 1);
  assert.ok(actions.state().questions.every((q) => !q.working && !q.proposal));
  assert.deepEqual(answers, []);
  host.question("new", "When will the pilot start?", "Guest");
  assert.equal(requests.length, 2);
  requests[1].finish(sent("It starts on Friday."));
  await tick();
  assert.deepEqual(answers, ["It starts on Friday."]);
});

test("network loss and host cancellation prevent late answers from reaching the room", async (t) => {
  const { host, requests, answers, actions } = await liveFixture(t, true);
  host.question("one", "What is the timeline?", "Host");
  host.cancel("one");
  assert.equal(requests[0].signal.aborted, true);
  requests[0].finish(sent("Late."));
  await tick();
  host.question("two", "How much time is left?", "Host");
  host.reconnecting!(true);
  host.reconnecting!(false);
  assert.equal(requests[1].signal.aborted, true);
  requests[1].finish(sent("Late again."));
  await tick();
  assert.ok(actions.state().questions[1].liveError);
  host.question("three", "What is the latest milestone?", "Guest");
  host.disconnect();
  assert.equal(requests[2].signal.aborted, true);
  requests[2].finish(sent("Late after disconnect."));
  await tick();
  assert.deepEqual(answers, []);
});
