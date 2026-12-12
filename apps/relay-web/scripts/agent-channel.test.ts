import {
  actOnRoomAttention,
  roomAttentionFor,
  watchRoomAttention,
} from "../src/room-attention.js";
import { RoomAgents } from "../src/room-agents.js";
import { createAgentPeer } from "../shared/agent-peer.js";
import {
  GuestRecap,
  guestQuotes,
  validGuestQuotes,
} from "../shared/guest-recap.js";
import { GuestHandoff } from "../src/guest-handoff.js";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocketServer, type WebSocket } from "ws";
import {
  attachConsultation,
  consultationRequest,
  closeConsultations,
} from "../src/consultation-manager.js";
import { createRoom, deleteRoom, publicRoomUrl } from "../src/rooms.js";
import {
  connectAgentChannel,
  parseAgentInvitation,
} from "../src/agent-channel.js";
import {
  closeSecureRoom,
  openSecureRoomSocket,
  roomAgents,
} from "../src/secure-room.js";
import { connectSecureRoom } from "../web/src/secure-room-client.js";
import { openHostRoom } from "../src/host-access.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { resolve, reject, promise };
}

async function localRoom(
  t: TestContext,
  send = (ws: WebSocket, data: string) => ws.send(data),
) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "ws://127.0.0.1:" + address.port;
  const room = createRoom("fixture", "Planning", {
    relayOrigin: origin,
    protectedRoute: true,
  });
  const invite = parseAgentInvitation(
    publicRoomUrl(room, "http://127.0.0.1"),
    origin,
  );
  t.after(async () => {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
    for (const ws of server.clients) ws.terminate();
    await new Promise<void>((r) => server.close(() => r()));
  });
  const deps = {
    agentInfo: async () => null,
    fetchFullHistory: async () => [],
    listRoomQuestions: async () => [],
    reply: async () => "Isolated reply",
    subscribeAgent: async () => () => {},
    postToRoom: async () => {
      throw new Error("private agent received room input");
    },
  };
  server.on("connection", (ws, req) => {
    void openSecureRoomSocket(
      req.url!,
      {
        send: (data) => send(ws, data),
        close: () => ws.close(),
        onMessage: (fn) => ws.on("message", (raw) => fn(raw.toString())),
        onClose: (fn) => ws.on("close", fn),
      },
      () => true,
      async () => false,
      deps,
    );
  });
  return { origin, room, invite, server };
}

test(
  "the browser host can approve its own real agent channel in one step",
  { timeout: 5000 },
  async (t) => {
    const { room, invite, origin } = await localRoom(t);
    // The trusted destination is only used to construct the host launch fragment.
    // Both encrypted transports below stay on the fixture's loopback server.
    room.relayOrigin = "wss://paseo-rooms.pyratz.com";
    const launch = new URL(openHostRoom(room)!);
    const ticket = new URLSearchParams(launch.hash.slice(1)).get("hostTicket")!;
    const owner = deferred<string>();
    const pending = deferred<string>();
    const approved = deferred<void>();
    const browser = await connectSecureRoom(
      {
        routeId: room.token,
        inviteSecret: invite.secret,
        hostPublicKey: invite.key,
        relayOrigin: origin,
      },
      "Jo",
      {
        onWelcome(w) {
          assert.deepEqual(w.hostApprovals, []);
          owner.resolve(w.participant!.agentKey);
        },
        onEvent(e) {
          if (e.type !== "host_approvals" || !e.requests.length) return;
          const [request] = e.requests;
          assert.equal(request.owner, "self");
          assert.equal(request.ownerName, "Jo");
          pending.resolve(request.id);
        },
        onClose() {},
        onError: (e) => pending.reject(e),
      },
      undefined,
      undefined,
      ticket,
    );
    t.after(() => browser.close());
    const ownerKey = await owner.promise;
    const abort = new AbortController();
    t.after(() => abort.abort());
    await connectAgentChannel(
      { ...invite, ownerKey, secret: ownerKey },
      "Design",
      "An untrusted label",
      {
        welcome() {},
        approve: () => approved.resolve(),
        question() {},
        cancel() {},
        disconnect() {},
      },
      abort.signal,
    );
    await browser.decideAgent(await pending.promise, true);
    await approved.promise;
    assert.equal(roomAgents(room).registrations()[0].status, "approved");
  },
);

test("both agents in a direct exchange receive the shared question and replies without routing prompts", () => {
  const agents = new RoomAgents(() => {});
  const ids = ["first-test-agent", "second-test-agent", "other-test-agent"];
  for (const id of ids) {
    agents.register(
      id,
      id,
      "Guest",
      () => {},
      () => {},
    );
    agents.approve(id);
  }
  const [first, second, other] = ids;
  const question = agents.ask(first, "Where to start?", "Sam", second);
  agents.reply(first, question, "Estimate usage", false);
  agents.reply(
    second,
    agents.snapshot().exchanges.at(-1)!.id,
    "Which disk?",
    false,
  );
  agents.reply(
    first,
    agents.snapshot().exchanges.at(-1)!.id,
    "The test volume",
    false,
  );
  const snapshot = agents.snapshot(true);
  for (const id of [first, second]) {
    const quotes = guestQuotes(snapshot, id);
    assert.ok(validGuestQuotes(quotes));
    assert.deepEqual(
      quotes.map((q) => q.text),
      ["Where to start?", "Estimate usage", "Which disk?", "The test volume"],
    );
    assert.equal(quotes.filter((q) => q.own).length, id === first ? 2 : 1);
  }
  assert.deepEqual(guestQuotes(snapshot, other), []);
});

test("Save and leave waits for replies published during a save and ignores stale receipts", async () => {
  const peer = "test-agent-123456";
  const agents = new RoomAgents(() => {});
  agents.register(
    peer,
    "QA",
    "Sam",
    () => {},
    () => {},
  );
  agents.approve(peer);
  const requests: string[] = [];
  const handoff = new GuestHandoff((kind, payload) => {
    if (kind === "agent_save_context")
      requests.push((payload as { requestId: string }).requestId);
  });
  function answer(text: string) {
    const id = agents.ask(peer, "Any update?", "Sam");
    agents.reply(peer, id, text, false);
    handoff.update(agents.snapshot(true), peer);
  }
  answer("One");
  const saving = handoff.request();
  assert.equal(handoff.request(), saving);
  answer("Two");
  handoff.confirm(requests[0], true);
  assert.equal(requests.length, 2);
  handoff.confirm(requests[0], false);
  assert.equal(handoff.upToDate, false);
  handoff.confirm(requests[1], true);
  assert.equal(await saving, "saved");
  assert.equal(handoff.upToDate, true);
  answer("Three");
  const failed = handoff.request();
  handoff.confirm(requests[2], false, "arbitrary connector error");
  assert.equal(await failed, "context_failed");
  assert.equal(handoff.upToDate, false);
  const interrupted = handoff.request();
  handoff.cancel();
  assert.equal(await interrupted, "context_unavailable");

  async function queueRetry() {
    const request = handoff.request();
    const id = requests.at(-1)!;
    handoff.confirm(id, false, "context_writer_busy");
    assert.equal(await request, "context_writer_busy");
    assert.equal(handoff.queued, true);
    return id;
  }
  const stale = await queueRetry();
  answer("Four");
  assert.equal(handoff.queued, false);
  assert.equal(handoff.confirm(stale, true), false);
  assert.equal(handoff.upToDate, false);
  const superseded = await queueRetry();
  const newer = handoff.request();
  assert.equal(handoff.queued, false);
  assert.equal(handoff.confirm(superseded, true), false);
  assert.equal(handoff.upToDate, false);
  assert.equal(handoff.request(), newer);
  handoff.cancel();
  assert.equal(await newer, "context_unavailable");
  const current = await queueRetry();
  assert.equal(handoff.confirm(current, true), true);
  assert.equal(handoff.queued, false);
  assert.equal(handoff.upToDate, true);
  assert.equal(handoff.confirm(current, true), false);
});

test("a delayed retry remembers its own recap and cannot undo a later successful save", async () => {
  const retries: Array<() => void> = [];
  const writes: string[] = [];
  const recap = new GuestRecap("Planning", async (text, _, delivered) => {
    writes.push(text);
    if (delivered) {
      retries.push(delivered);
      throw new Error("context_writer_busy");
    }
  });
  let receipts = 0;
  const notify = () => receipts++;
  const add = (text: string) =>
    recap.add([{ id: text, speaker: "Sam", text, own: false }]);
  add("First decision");
  await assert.rejects(recap.deliver(false, notify), /context_writer_busy/);
  add("Correction");
  retries[0]();
  retries[0]();
  assert.equal(receipts, 1);
  await assert.rejects(recap.deliver(false, notify), /context_writer_busy/);
  add("Final decision");
  await recap.deliver();
  retries[1]();
  await recap.deliver(true);
  assert.equal(receipts, 1);
  assert.equal(writes.length, 3);
  assert.match(writes[2], /Final decision/);
});

test("a terminal save waits for the manual save, keeps the newest quotes, and handles replay", async () => {
  const first = deferred<void>();
  const started = deferred<void>();
  const saved: string[] = [];
  const recap = new GuestRecap("Planning", async (text) => {
    saved.push(text);
    started.resolve();
    await first.promise;
  });
  const peer = "test-agent-123456";
  const agents = new RoomAgents(() => {});
  agents.register(
    peer,
    "QA",
    "Sam",
    () => {},
    () => {},
  );
  agents.approve(peer);
  const id = agents.ask(peer, "What changed?", "Sam");
  agents.reply(peer, id, "\u0001".repeat(2200), false);
  const quotes = guestQuotes(agents.snapshot(true), peer);
  assert.ok(validGuestQuotes(quotes));
  recap.add(quotes);
  const save = recap.deliver();
  await started.promise;
  for (let i = 0; i < 10; i++) {
    recap.add([
      {
        id: "test-quote-123456" + i,
        speaker: "Sam",
        own: false,
        text: String(i).repeat(2000),
      },
    ]);
  }
  const end = recap.deliver();
  assert.equal(saved.length, 1);
  first.resolve();
  await Promise.all([save, end]);
  await recap.deliver();
  assert.equal(saved.length, 2);
  assert.ok(saved.every((t) => t.length < 12000));
  assert.match(saved[1], /9999999/);
  assert.doesNotMatch(saved[1], /0000000|What changed/);
});

test(
  "only the guest owner can save, and authenticated room end returns each guest's own latest discussion",
  { timeout: 8_000 },
  async (t) => {
    const { room, invite, origin } = await localRoom(t);
    const agents = roomAgents(room);
    const finalAnswer = deferred<void>();
    async function guest(name: string) {
      const owner = deferred<string>();
      const savedNotice = deferred<string>();
      const queuedIds = new Set<string>();
      const completeRetry = deferred<() => void>();
      const browser = await connectSecureRoom(
        {
          routeId: room.token,
          inviteSecret: invite.secret,
          hostPublicKey: invite.key,
          relayOrigin: origin,
        },
        name,
        {
          onWelcome(w) {
            owner.resolve(w.participant!.agentKey);
          },
          onEvent(e) {
            if (e.type === "collaboration") {
              for (const agent of e.collaboration.ownedAgents ?? [])
                if (agent.contextQueued) queuedIds.add(agent.id);
              const saved = e.collaboration.ownedAgents?.find(
                (a) => a.contextSaved,
              );
              if (saved) savedNotice.resolve(saved.id);
            }
            if (
              e.type === "collaboration" &&
              e.collaboration.exchanges.some(
                (turn) => turn.answer === "Final host correction",
              )
            )
              finalAnswer.resolve();
          },
          onClose() {},
          onError: (e) => owner.reject(e),
        },
      );
      t.after(() => browser.close());
      const ownerKey = await owner.promise;
      const controller = new AbortController();
      t.after(() => controller.abort());
      const welcome = deferred<string>(),
        approved = deferred<void>(),
        ended = deferred<void>();
      const saved: string[] = [];
      const finalSaves: boolean[] = [];
      let asked = deferred<string>();
      let saveError: string | undefined;
      const peer = await connectAgentChannel(
        { ...invite, ownerKey, secret: ownerKey },
        name + " agent",
        name,
        {
          welcome: (_, __, id) => welcome.resolve(id!),
          approve: () => approved.resolve(),
          question: (id) => asked.resolve(id),
          cancel() {},
          async saveContext(text, final = false, delivered) {
            if (saveError === "context_writer_busy" && delivered)
              completeRetry.resolve(() => {
                saved.push(text);
                finalSaves.push(final);
                delivered();
              });
            if (saveError) throw new Error(saveError);
            saved.push(text);
            finalSaves.push(final);
          },
          disconnect: () => ended.resolve(),
        },
        controller.signal,
      );
      const id = await welcome.promise;
      agents.approve(id);
      await approved.promise;
      return {
        browser,
        id,
        saved,
        finalSaves,
        savedNotice: savedNotice.promise,
        queuedIds,
        completeRetry: completeRetry.promise,
        ended: ended.promise,
        setSaveError(message?: string) {
          saveError = message;
        },
        async answer(text: string) {
          const question = await asked.promise;
          asked = deferred<string>();
          assert.equal(await peer.release(question, text), "accepted");
        },
      };
    }

    const sam = await guest("Sam");
    const jo = await guest("Jo");
    await assert.rejects(sam.browser.saveAgentContext(sam.id), /context_empty/);
    const author = "test-human-author-123";
    agents.post(author, "Sam", "People only message", [], [], "", false);
    agents.converse(
      author,
      "Sam",
      "What did we decide?",
      [],
      [agents.registrations().find((a) => a.id === sam.id)!],
      () => true,
      undefined,
      async (input) =>
        input.fromAgent ? "Final host correction" : "First host answer",
      () => true,
    );
    await sam.answer("My recommendation");
    await finalAnswer.promise;
    sam.setSaveError("context_writer_busy: private session details");
    await assert.rejects(sam.browser.saveAgentContext(sam.id), {
      message: "context_failed",
    });
    sam.setSaveError("context_writer_busy");
    await assert.rejects(jo.browser.saveAgentContext(sam.id), {
      message: "context_unavailable",
    });
    await assert.rejects(sam.browser.saveAgentContext(sam.id), {
      message: "context_writer_busy",
    });
    assert.deepEqual([...sam.queuedIds], [sam.id]);
    assert.deepEqual(sam.saved, []);
    sam.setSaveError();
    (await sam.completeRetry)();
    assert.equal(await sam.savedNotice, sam.id);
    await sam.browser.saveAgentContext(sam.id);
    await sam.browser.saveAgentContext(sam.id);
    assert.equal(sam.saved.length, 1);
    assert.match(sam.saved[0], /What did we decide\?/);
    assert.match(
      sam.saved[0],
      /"yourContribution":true,"message":"My recommendation"/,
    );
    assert.match(sam.saved[0], /Final host correction/);
    agents.ask(jo.id, "Jo's topic?", "Host");
    await jo.answer("Jo's answer");
    assert.equal(jo.queuedIds.size, 0);
    agents.ask(sam.id, "Any update?", "Host");
    await sam.answer("Latest decision");
    assert.equal(jo.saved.length, 0);
    deleteRoom(room.token);
    await closeSecureRoom(room.token, room, "revoked");
    await Promise.all([sam.ended, jo.ended]);
    assert.deepEqual(sam.finalSaves, [false, true]);
    assert.deepEqual(jo.finalSaves, [true]);
    assert.equal(sam.saved.length, 2);
    assert.match(sam.saved[1], /Latest decision/);
    assert.doesNotMatch(sam.saved.join(""), /People only|Jo's/);
    assert.equal(jo.saved.length, 1);
    assert.match(jo.saved[0], /Jo's answer/);
    assert.doesNotMatch(
      jo.saved[0],
      /People only|My recommendation|Latest decision/,
    );
  },
);

test(
  "only an encrypted host revoke ends live browser and agent sessions, even with a leave in flight",
  { timeout: 8_000 },
  async (t) => {
    let draining = false;
    const writing = deferred<void>();
    const flush = deferred<void>();
    const { invite, origin, room, server } = await localRoom(
      t,
      async (ws, data) => {
        if (draining) {
          writing.resolve();
          await flush.promise;
        }
        ws.send(data);
      },
    );
    const guest = async (name: string) => {
      const welcome = deferred<void>();
      const closed = deferred<void>();
      const events: string[] = [];
      const browser = await connectSecureRoom(
        {
          routeId: invite.routeId,
          inviteSecret: invite.secret,
          hostPublicKey: invite.key,
          relayOrigin: origin,
        },
        name,
        {
          onWelcome: () => welcome.resolve(),
          onEvent(event) {
            if (event.type === "room_revoked") events.push(event.type);
          },
          onClose() {
            events.push("close");
            closed.resolve();
          },
          onError: (e) => closed.reject(e),
        },
      );
      t.after(() => browser.close());
      await welcome.promise;
      return { browser, events, closed: closed.promise };
    };

    const interrupted = await guest("Sam");
    // The relay can pick any WebSocket close code and reason.
    for (const ws of server.clients) ws.close(4004, "room revoked");
    await interrupted.closed;
    assert.deepEqual(interrupted.events, ["close"]);
    const shutdown = await guest("Sam");
    await closeSecureRoom(room.token);
    await shutdown.closed;
    assert.deepEqual(shutdown.events, ["close"]);

    const maya = await guest("Maya");
    const leo = await guest("Leo");
    const controller = new AbortController();
    t.after(() => controller.abort());
    const paired = deferred<void>();
    const disconnected = deferred<void>();
    await connectAgentChannel(
      invite,
      "Ledger",
      "Maya",
      {
        welcome: () => paired.resolve(),
        approve() {},
        question() {},
        cancel() {},
        reconnecting: () =>
          disconnected.reject(new Error("revoked agent retried")),
        disconnect: () => disconnected.resolve(),
      },
      controller.signal,
    );
    await paired.promise;
    const agents = roomAgents(room);
    // Queue an update, then revoke before it is sent. Its cancellation must
    // not tear down the transport ahead of the terminal record.
    agents.approve(agents.registrations()[0].id);
    draining = true;
    const leaving = assert.rejects(
      maya.browser.leaveRoom(),
      /connection_closed/,
    );
    assert.ok(deleteRoom(room.token));
    const revoked = closeSecureRoom(room.token, room, "revoked");
    await writing.promise;
    assert.deepEqual(agents.registrations(), []);
    assert.deepEqual(maya.events, []);
    flush.resolve();
    await Promise.all([
      revoked,
      leaving,
      maya.closed,
      leo.closed,
      disconnected.promise,
    ]);
    for (const guest of [maya, leo])
      assert.deepEqual(guest.events, ["room_revoked", "close"]);
  },
);

test("brief and native peers keep a quiet encrypted session alive and honor abort", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  const sent: string[] = [];
  let transmit!: (kind: string, payload: Record<string, unknown>) => void;
  const peer = createAgentPeer(
    {
      welcome() {},
      approve() {},
      question() {},
      cancel() {},
      disconnect() {},
    },
    controller.signal,
    async (receive) => {
      let seq = 0;
      const sessionId = crypto.randomUUID();
      transmit = (kind, payload) =>
        receive(
          JSON.stringify({
            v: 2,
            seq: ++seq,
            id: crypto.randomUUID(),
            sessionId,
            kind,
            payload,
          }),
        );
      return {
        async send(bytes) {
          sent.push(JSON.parse(new TextDecoder().decode(bytes)).kind);
        },
      };
    },
  );
  await peer.join({ secret: "a".repeat(43) }, "Billing", "Lee");
  transmit("agent_welcome", {
    agentId: crypto.randomUUID(),
    status: "pending",
    pairingCode: "123456",
    roomLabel: "Review",
    resumeKey: "b".repeat(43),
  });
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(60_000);
    transmit("agent_pong", {});
  }
  controller.abort();
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual(sent, [
    "join_agent",
    ...Array(10).fill("agent_ping"),
    "agent_disconnect",
  ]);
});

test("resumption is scoped to one agent, survives stale close events, preserves pauses and expires offline", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const agents = new RoomAgents(() => {});
  const link = {},
    replacement = {},
    secret = "a".repeat(43),
    id = crypto.randomUUID();
  const noop = () => {};
  agents.register(id, "Billing", "Lee", noop, noop, "owner", {
    key: secret,
    link,
  });
  agents.approve(id);
  assert.ok(agents.pauseOwned(id, "owner", true));
  assert.equal(agents.canResume(id, "b".repeat(43)), false);
  assert.equal(agents.canResume(crypto.randomUUID(), secret), false);
  assert.throws(
    () => agents.resume(id, "b".repeat(43), replacement, noop, noop),
    /agent_unavailable/,
  );
  assert.ok(agents.resume(id, secret, replacement, noop, noop).paused);
  agents.detach(id, link);
  assert.equal(agents.isOffline(id), false);
  assert.equal(agents.snapshot().agents[0].paused, true);
  assert.equal(
    JSON.stringify([
      agents.snapshot(),
      agents.registrations(),
      agents.ownedBy("owner"),
    ]).includes(secret),
    false,
  );
  agents.detach(id, replacement);
  t.mock.timers.tick(7 * 24 * 60 * 60_000);
  assert.equal(agents.canResume(id, secret), false);
  assert.deepEqual(agents.registrations(), []);
});

test(
  "a consumed owner invitation resumes after a dropped socket without double delivery, and removal revokes retries",
  { timeout: 8_000 },
  async (t) => {
    const { invite, origin, room, server } = await localRoom(t);
    const key = deferred<string>();
    const browser = await connectSecureRoom(
      {
        routeId: invite.routeId,
        inviteSecret: invite.secret,
        hostPublicKey: invite.key,
        relayOrigin: origin,
      },
      "Maya",
      {
        onWelcome(w) {
          key.resolve(w.participant!.agentKey);
        },
        onEvent() {},
        onClose() {},
        onError(e) {
          key.reject(e);
        },
      },
    );
    t.after(() => browser.close());
    const ownerKey = await key.promise;
    const controller = new AbortController();
    t.after(() => controller.abort());
    const welcome = deferred<void>(),
      approved = deferred<void>(),
      ended = deferred<void>();
    let interrupted = deferred<void>(),
      asked = deferred<string>();
    const delivered: string[] = [];
    const recaps: string[] = [];
    let welcomes = 0,
      approvals = 0;
    const connector = await connectAgentChannel(
      { ...invite, ownerKey, secret: ownerKey },
      "Launch",
      "Maya",
      {
        welcome() {
          welcomes++;
          welcome.resolve();
        },
        approve() {
          approvals++;
          approved.resolve();
        },
        question(id) {
          delivered.push(id);
          asked.resolve(id);
        },
        async saveContext(text) {
          recaps.push(text);
        },
        cancel() {},
        reconnecting(retrying) {
          if (retrying) interrupted.resolve();
        },
        disconnect() {
          ended.resolve();
        },
      },
      controller.signal,
    );
    await welcome.promise;
    const agents = roomAgents(room);
    const [{ id }] = agents.registrations();
    agents.approve(id);
    await approved.promise;
    const first = agents.ask(id, "Pilot date?", "Host");
    await asked.promise;
    const drop = async () => {
      interrupted = deferred<void>();
      const ws = [...server.clients].at(-1)!;
      const closed = once(ws, "close");
      ws.terminate();
      await Promise.all([closed, interrupted.promise]);
      assert.equal(agents.isOffline(id), true);
    };
    await drop();
    assert.equal(await connector.release(first, "June 8"), "accepted");
    assert.equal(agents.isOffline(id), false);
    assert.deepEqual(delivered, [first]);
    assert.equal(agents.snapshot().exchanges[0].answer, "June 8");
    await drop();
    asked = deferred<string>();
    const second = agents.ask(id, "Seats?", "Host");
    assert.equal(await asked.promise, second);
    assert.deepEqual(delivered, [first, second]);
    assert.equal(welcomes, 1);
    assert.equal(approvals, 1);
    await drop();
    await browser.removeMyAgent(id);
    await ended.promise;
    assert.equal(await connector.release(second, "24"), "rejected");
    assert.deepEqual(
      recaps,
      [],
      "transport loss and removal are not host revocations",
    );
    assert.equal(agents.snapshot().exchanges.at(-1)?.status, "closed");
    assert.deepEqual(agents.registrations(), []);
  },
);

test(
  "lost receipts are reconciled on resume and a stopped turn never publishes after recovery",
  { timeout: 8_000 },
  async (t) => {
    let dropReceipt = false;
    const { invite, room, server } = await localRoom(t, (ws, data) => {
      if (dropReceipt) {
        dropReceipt = false;
        ws.terminate();
      } else ws.send(data);
    });
    const controller = new AbortController();
    t.after(() => controller.abort());
    const welcome = deferred<void>(),
      approved = deferred<void>(),
      interrupted = deferred<void>();
    let asked = deferred<void>(),
      attempts = 0,
      drops = 0;
    const connector = await connectAgentChannel(
      invite,
      "Credits",
      "Lee",
      {
        welcome() {
          welcome.resolve();
        },
        approve() {
          approved.resolve();
        },
        question() {
          attempts++;
          asked.resolve();
        },
        cancel() {},
        reconnecting(value) {
          if (value && ++drops === 2) interrupted.resolve();
        },
        disconnect() {},
      },
      controller.signal,
    );
    await welcome.promise;
    const agents = roomAgents(room);
    const [{ id }] = agents.registrations();
    agents.approve(id);
    await approved.promise;
    const first = agents.ask(id, "Expires?", "Host");
    await asked.promise;
    dropReceipt = true;
    assert.equal(await connector.release(first, "Never"), "accepted");
    assert.equal(attempts, 1);
    assert.equal(agents.snapshot().exchanges.length, 1);
    asked = deferred<void>();
    const second = agents.ask(id, "Start?", "Host");
    await asked.promise;
    [...server.clients][0].terminate();
    await interrupted.promise;
    const response = connector.release(second, "Tomorrow");
    assert.equal(agents.stop(second), true);
    assert.equal(await response, "rejected");
    assert.equal(agents.snapshot().exchanges.at(-1)?.answer, undefined);
    const closed = once([...server.clients][0], "close");
    controller.abort();
    await closed;
    assert.deepEqual(agents.registrations(), []);
  },
);

test(
  "an Auto question can reach a second encrypted agent without another user action or a host session turn",
  { timeout: 8_000 },
  async (t) => {
    const { invite, origin, room } = await localRoom(t);
    const roster = roomAgents(room);
    const controller = new AbortController();
    t.after(() => controller.abort());
    const seen: Array<{ name: string; question: string; peers?: string[] }> =
      [];
    for (const [name, response] of [
      ["Launch", "@Billing, How many seats are reserved?"],
      ["Billing", "We have 24 seats."],
    ]) {
      const paired = deferred<void>(),
        approved = deferred<void>();
      const channel = await connectAgentChannel(
        invite,
        name,
        "Lee",
        {
          welcome() {
            paired.resolve();
          },
          approve() {
            approved.resolve();
          },
          question(id, question, _by, peers) {
            seen.push({ name, question, peers });
            void channel.release(id, response);
          },
          cancel() {},
          disconnect() {},
        },
        controller.signal,
      );
      await paired.promise;
      roster.approve(roster.registrations().find((r) => r.name === name)!.id);
      await approved.promise;
    }
    const ready = deferred<void>(),
      complete = deferred<string>();
    const browser = await connectSecureRoom(
      {
        routeId: invite.routeId,
        inviteSecret: invite.secret,
        hostPublicKey: invite.key,
        relayOrigin: origin,
      },
      "Alex",
      {
        onWelcome() {
          ready.resolve();
        },
        onEvent(event) {
          if (event.type !== "collaboration") return;
          const answer = event.collaboration.threads?.at(-1)?.answer;
          if (answer) complete.resolve(answer);
        },
        onError(e) {
          complete.reject(e);
        },
        onClose() {},
      },
    );
    t.after(() => browser.close());
    await ready.promise;
    const auto = { mode: "auto" as const, agentIds: [], participantIds: [] };
    const text = "What’s the launch capacity?";
    const key = crypto.randomUUID();
    const thread = await browser.sendRoomMessage(text, auto, key);
    assert.equal(await complete.promise, "We have 24 seats.");
    assert.equal(await browser.sendRoomMessage(text, auto, key), thread);
    roster.setPaused(true);
    await browser.sendRoomMessage(text, auto, crypto.randomUUID());
    assert.deepEqual(seen, [
      { name: "Launch", question: text, peers: ["Billing"] },
      {
        name: "Billing",
        question: "How many seats are reserved?",
        peers: undefined,
      },
    ]);
    assert.equal(roster.snapshot(true).threads?.at(-1)?.status, "sent");
  },
);

test(
  "a native connector pairs with a browser, answers, and revokes across the real encrypted channels",
  { timeout: 8_000 },
  async (t) => {
    const { room, invite, origin } = await localRoom(t);
    const controller = new AbortController();
    t.after(() => controller.abort());
    const pending = deferred<string>();
    const approved = deferred<void>();
    const asked = deferred<{ id: string; text: string }>();
    const connector = await connectAgentChannel(
      invite,
      "Credits",
      "Vic",
      {
        welcome(label, code) {
          assert.equal(label, "Planning");
          pending.resolve(code);
        },
        approve: () => approved.resolve(),
        question: (id, text) => asked.resolve({ id, text }),
        cancel: () => {},
        disconnect: () => {},
      },
      controller.signal,
    );
    const pair = await pending.promise;
    const [registered] = roomAgents(room).registrations();
    assert.equal(registered.pairingCode, pair);
    const [admission] = roomAttentionFor(room.agentId);
    assert.ok(admission?.kind === "admission");
    assert.equal(admission.code, pair);
    await actOnRoomAttention(room.agentId, admission.id, { action: "approve" });
    assert.deepEqual(roomAttentionFor(room.agentId), []);
    await approved.promise;
    const welcomed = deferred<void>();
    const published = deferred<void>();
    const browser = await connectSecureRoom(
      {
        routeId: invite.routeId,
        inviteSecret: invite.secret,
        hostPublicKey: invite.key,
        relayOrigin: origin,
      },
      "Tester",
      {
        onWelcome(w) {
          assert.equal(w.collaboration?.agents[0].name, "Credits");
          welcomed.resolve();
        },
        onEvent(e) {
          if (
            e.type === "collaboration" &&
            e.collaboration.exchanges.at(-1)?.answer === "They roll over."
          )
            published.resolve();
        },
        onClose() {},
        onError(error) {
          published.reject(error);
          welcomed.reject(error);
        },
      },
    );
    t.after(() => browser.close());
    await welcomed.promise;
    await browser.askAgent(registered.id, "Do credits expire?");
    const q = await asked.promise;
    assert.equal(q.text, "Do credits expire?");
    assert.equal(await connector.release(q.id, "They roll over."), "accepted");
    assert.equal(await connector.release(q.id, "Duplicate reply"), "rejected");
    await published.promise;
    assert.equal(
      roomAgents(room).snapshot().exchanges[0].answer,
      "They roll over.",
    );
  },
);

test(
  "an owner can disconnect during an unacknowledged release, save confirmed answers, and then dismiss",
  { timeout: 8_000 },
  async (t) => {
    const joined = deferred<void>();
    const dropped = deferred<void>();
    let dropReceipt = false;
    const { origin, room } = await localRoom(t, (ws, data) => {
      if (dropReceipt) dropped.resolve();
      else {
        ws.send(data);
        if (host.registrations().length) joined.resolve();
      }
    });
    const host = roomAgents(room);
    const api = ["api", "consultations"];
    const questions = new Map([
      ["First question?", deferred<void>()],
      ["Second question?", deferred<void>()],
    ]);
    const recorded: string[] = [];
    const saved: string[] = [];
    const inviteUrl = publicRoomUrl(room, "http://127.0.0.1");
    t.after(() => closeConsultations());
    const { id } = await attachConsultation(
      {
        name: "Credits",
        ownerName: "Vic",
        sourceAgentId: "private-fixture",
        approvedNotes: "",
        inviteUrl,
      },
      origin,
      async () => ({
        provider: null,
        async answer(text) {
          questions.get(text)?.resolve();
          return null;
        },
        record(_question, answer) {
          recorded.push(answer);
        },
        async save(text) {
          saved.push(text);
        },
        close() {},
      }),
    );
    const admin = [...api, id];
    const getView = async () => {
      const list = await consultationRequest("GET", api, null, origin);
      assert.ok("consultations" in list && list.consultations);
      return list.consultations.find((c) => c.id === id);
    };
    await joined.promise;
    const [connector] = host.registrations();
    assert.ok(connector && host.approve(connector.id));
    const perform = (op: string, body: unknown) =>
      consultationRequest("POST", [...admin, op], body, origin);
    const ask = async (text: string) => {
      host.ask(connector.id, text, "Host");
      await questions.get(text)!.promise;
      return (await getView())!.questions.at(-1)!.id;
    };
    const ownerAlert = deferred<string>();
    const unwatch = watchRoomAttention((target, item) => {
      if (target === "private-fixture" && item?.kind === "question")
        ownerAlert.resolve(item.id);
    });
    t.after(unwatch);
    const first = await ask("First question?");
    const attentionId = await ownerAlert.promise;
    await assert.rejects(
      actOnRoomAttention(room.agentId, attentionId, {
        action: "answer",
        text: "Wrong account",
      }),
    );
    await actOnRoomAttention("private-fixture", attentionId, {
      action: "answer",
      text: "Confirmed answer.",
    });
    assert.deepEqual(roomAttentionFor("private-fixture"), []);
    const second = await ask("Second question?");
    dropReceipt = true;
    const inFlight = perform("reply", {
      questionId: second,
      text: "Possibly delivered answer.",
    });
    await dropped.promise;
    assert.equal((await getView())!.questions.at(-1)!.state, "sending");
    assert.equal(
      host.snapshot().exchanges.at(-1)?.answer,
      "Possibly delivered answer.",
    );
    await perform("disconnect", {});
    await inFlight;
    const retained = (await getView())!;
    assert.equal(retained.status, "disconnected");
    assert.deepEqual(
      retained.questions.map((q) => [q.state, q.answer]),
      [
        ["answered", "Confirmed answer."],
        ["unconfirmed", undefined],
      ],
    );
    assert.deepEqual(recorded, ["Confirmed answer."]);
    await assert.rejects(
      perform("reply", { questionId: second, text: "Retry" }),
      /question_unavailable/,
    );
    await assert.rejects(
      perform("save", { questionId: second, part: "answer" }),
      /message_unavailable/,
    );
    await perform("save", { questionId: first, part: "answer" });
    assert.deepEqual(saved, ["Confirmed answer."]);
    await consultationRequest("DELETE", admin, null, origin);
    assert.equal(await getView(), undefined);
  },
);

test(
  "a Paseo guest answers more than 48 routine questions with a single authorization",
  { timeout: 8000 },
  async (t) => {
    const { origin, room } = await localRoom(t);
    const host = roomAgents(room);
    const admitted = deferred<string>();
    const alerts: string[] = [];
    const source = "auto-credits";
    const stop = watchRoomAttention((agentId, item) => {
      if (agentId === room.agentId && item?.kind === "admission")
        admitted.resolve(item.id);
      if (agentId === source && item) alerts.push(item.kind);
    });
    t.after(stop);
    t.after(() => closeConsultations());
    let published = deferred<void>();
    let received: unknown;
    const { id } = await attachConsultation(
      {
        name: "Credits",
        ownerName: "Owner",
        sourceAgentId: source,
        autoReply: true,
        approvedNotes: "",
        inviteUrl: publicRoomUrl(room, "http://127.0.0.1"),
      },
      origin,
      async () => ({
        provider: null,
        async answer(text, _signal, peers, _file, message) {
          received = { text, peers, message };
          return "Approved answer.";
        },
        record() {
          published.resolve();
        },
        async save() {},
        close() {},
      }),
    );
    await actOnRoomAttention(room.agentId, await admitted.promise, {
      action: "approve",
    });
    const [guest] = host.registrations();
    for (let i = 0; i < 52; i++) {
      published = deferred<void>();
      host.ask(guest.id, "Question " + i, "Host");
      await published.promise;
    }
    // A follow-up still carries its own room context after the local view
    // has recycled older questions. Context must stay out of saved Q&A.
    published = deferred<void>();
    const question = "@Credits, Confirm the pilot dates";
    host.converse(
      crypto.randomUUID(),
      "Maya",
      "Check the June launch",
      [],
      [],
      () => true,
      undefined,
      async ({ fromAgent }) => (fromAgent ? "Confirmed." : question),
      () => true,
    );
    await published.promise;
    assert.deepEqual(received, {
      text: question,
      peers: ["Host agent"],
      message: {
        agentName: "Credits",
        askedBy: "Host agent",
        context: JSON.stringify({
          speaker: "Maya",
          text: "Check the June launch",
        }),
      },
    });
    const state = await consultationRequest(
      "GET",
      ["api", "consultations"],
      null,
      origin,
    );
    assert.ok("consultations" in state && state.consultations);
    const current = state.consultations.find((c) => c.id === id);
    assert.equal(current?.status, "approved");
    assert.equal(current?.questions.length, 48);
    assert.doesNotMatch(JSON.stringify(current), /Check the June launch/);
    assert.deepEqual(alerts, []);
  },
);

test("a question can wait over a weekend before its seven-day deadline releases the agent", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const day = 24 * 60 * 60_000;
  const roster = new RoomAgents(() => {});
  roster.register(
    "credits",
    "Credits",
    "Vic",
    () => {},
    () => {},
  );
  roster.approve("credits");
  const question = roster.ask("credits", "When do credits renew?", "Alex");
  t.mock.timers.tick(3 * day);
  assert.equal(roster.snapshot().exchanges[0].status, "pending");
  assert.throws(
    () => roster.ask("credits", "Next question?", "Alex"),
    /agent_busy/,
  );
  assert.equal(roster.reply("credits", question, "In January.", false), true);
  const next = roster.ask("credits", "Which plan?", "Alex");
  t.mock.timers.tick(7 * day);
  assert.equal(roster.snapshot().exchanges.at(-1)?.status, "closed");
  assert.equal(roster.reply("credits", next, "Late", false), false);
  assert.doesNotThrow(() => roster.ask("credits", "Ready?", "Alex"));
  roster.remove("credits");
});
