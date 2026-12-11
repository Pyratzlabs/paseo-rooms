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
    roomAgents(room).approve(registered.id);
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
    const first = await ask("First question?");
    await perform("reply", { questionId: first, text: "Confirmed answer." });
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
