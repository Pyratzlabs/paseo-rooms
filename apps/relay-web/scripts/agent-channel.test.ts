import {
  actOnRoomAttention,
  roomAttentionFor,
  watchRoomAttention,
} from "../src/room-attention.js";
import { RoomAgents } from "../src/room-agents.js";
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
    subscribeAgent: async () => () => {},
    sendToAgent: async () => {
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
  return { origin, room, invite };
}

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
        async answer() {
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
