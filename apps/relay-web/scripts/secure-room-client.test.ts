import assert from "node:assert/strict";
import test from "node:test";
import { parseSecureStreamEvent } from "../web/src/secure-room-client.js";

test("secure stream parser distinguishes supported, unsupported, and malformed events", () => {
  assert.deepEqual(
    parseSecureStreamEvent({
      type: "stream",
      event: { type: "attention_required", reason: "finished" },
    }),
    {
      type: "stream",
      event: { type: "attention_required", reason: "finished" },
    },
  );
  assert.equal(
    parseSecureStreamEvent({
      type: "stream",
      event: { type: "future_paseo_event" },
    }),
    "unsupported",
  );
  assert.equal(
    parseSecureStreamEvent({ type: "stream", event: { type: 42 } }),
    null,
  );
  assert.equal(
    parseSecureStreamEvent({ type: "stream", event: { type: "timeline" } }),
    null,
  );
  assert.equal(
    parseSecureStreamEvent({ type: "presence", participants: "not-an-array" }),
    null,
  );
});

test(
  "browser secure client handles question and image receipts over an encrypted socket",
  { timeout: 8000 },
  async () => {
    const { WebSocketServer } = await import("ws");
    const { readFileSync } = await import("node:fs");
    const { createRoom, deleteRoom } = await import("../src/rooms.js");
    const { openSecureRoomSocket, closeSecureRoom } =
      await import("../src/secure-room.js");
    const { connectSecureRoom } =
      await import("../web/src/secure-room-client.js");
    const room = createRoom("agent", "Launch review", {
      description: "Review the launch plan with the team.",
    });
    const wss = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => wss.once("listening", resolve));
    const address = wss.address();
    assert.ok(typeof address === "object" && address);
    let sent = 0;
    let allowed = false;
    const answers: unknown[] = [];
    let metadata: import("../shared/room-attachments.js").RoomImage | undefined;
    wss.on("connection", (ws, req) => {
      void openSecureRoomSocket(
        req.url!,
        {
          get bufferedAmount() {
            return ws.bufferedAmount;
          },
          send: (data) => ws.send(data),
          close: (code, reason) => ws.close(code, reason),
          onMessage: (handler) =>
            ws.on("message", (data) => handler(data.toString())),
          onClose: (handler) => ws.on("close", handler),
        },
        () => allowed,
        async (_room, questionId, payload) => {
          if (questionId === "stale") return false;
          answers.push(payload);
          return true;
        },
        {
          agentInfo: async () => null,
          fetchFullHistory: async () => [],
          listRoomQuestions: async () => [
            {
              kind: "question",
              id: "database",
              title: "Which database?",
              description: null,
              actions: [{ id: "postgres", label: "PostgreSQL" }],
              prompts: [],
              plan: null,
            },
            {
              kind: "question",
              id: "prompt",
              title: "Which environment?",
              description: null,
              actions: [],
              prompts: [
                {
                  question: "Which environment?",
                  header: "Environment",
                  options: [{ label: "Development", description: null }],
                  multiSelect: false,
                  allowOther: false,
                },
              ],
              plan: null,
            },
            // Simulate an older adapter returning an approval alongside questions.
            {
              kind: "plan",
              id: "approval",
              title: "Implement plan?",
              description: null,
              actions: [{ id: "approve", label: "Implement" }],
              prompts: [],
              plan: "Owner only",
            } as never,
          ],
          reply: async () => "Isolated reply",
          subscribeAgent: async () => () => {},
          postToRoom: async (_id, text, options) => {
            sent++;
            const { decorateRoomItem } =
              await import("../src/room-attachments.js");
            metadata = (
              decorateRoomItem(room, {
                type: "user_message",
                text,
                messageId: options!.messageId,
              }) as {
                roomImages: import("../shared/room-attachments.js").RoomImage[];
              }
            ).roomImages[0];
            assert.equal(text, "[Alice]\ncaption");
            assert.ok(options?.messageId);
            assert.deepEqual(
              Buffer.from(options!.images![0].data, "base64"),
              bytes,
            );
          },
        },
      );
    });
    const original = readFileSync(
      new URL("./fixtures/room-images/fixture.jpeg", import.meta.url),
    );
    // A legal opaque APP15 segment makes this fixture cross multiple 24KiB chunks.
    const app = Buffer.alloc(60004);
    app[0] = 255;
    app[1] = 239;
    app.writeUInt16BE(60002, 2);
    const bytes = Buffer.concat([
      original.subarray(0, 2),
      app,
      original.subarray(2),
    ]);
    let ready!: () => void;
    const welcomed = new Promise<void>((resolve) => {
      ready = resolve;
    });
    let errored: Error | undefined;
    const session = await connectSecureRoom(
      {
        routeId: room.token,
        inviteSecret: room.inviteSecret,
        hostPublicKey: room.hostPublicKey,
        relayOrigin: `ws://127.0.0.1:${address.port}`,
      },
      "Alice",
      {
        onWelcome(value) {
          assert.equal(value.room.label, "Launch review");
          assert.equal(
            value.room.description,
            "Review the launch plan with the team.",
          );
          assert.deepEqual(
            value.room.questions?.map((q) => q.id),
            ["database", "prompt"],
          );
          assert.equal(value.images, true);
          assert.equal(value.answerReceipts, true);
          ready();
        },
        onEvent() {},
        onClose() {},
        onError(error) {
          errored = error;
        },
      },
    );
    try {
      await welcomed;
      await assert.rejects(
        session.answer("stale", "approve"),
        /answer_rejected/,
      );
      await assert.rejects(
        session.answer("approval", "approve"),
        /answer_rejected/,
      );
      const prompts = [{ questionIndex: 0, optionLabels: ["Development"] }];
      assert.equal(await session.answer("database", "postgres"), true);
      assert.equal(await session.answerPrompts("prompt", prompts), true);
      await assert.rejects(
        session.answer("database", "postgres"),
        /answer_rejected/,
      );
      assert.deepEqual(answers, [
        { actionId: "postgres" },
        { answers: prompts },
      ]);
      await assert.rejects(
        session.sendMessage("x".repeat(70 * 1024)),
        /message_too_large/,
      );
      const key = crypto.randomUUID().replaceAll("-", "");
      const progress: number[] = [];
      await assert.rejects(
        session.sendImageMessage(
          "caption",
          new File([bytes], "photo.jpeg", { type: "image/jpeg" }),
          key,
          () => {},
        ),
        /rate_limited/,
      );
      allowed = true;
      const receipt = await session.sendImageMessage(
        "caption",
        new File([bytes], "photo.jpeg", { type: "image/jpeg" }),
        key,
        (value) => progress.push(value),
      );
      assert.equal(receipt.status, "accepted");
      assert.ok(progress.length >= 3);
      assert.equal(progress.at(-1), 100);
      assert.equal(sent, 1);
      const again = await session.sendImageMessage(
        "caption",
        new File([bytes], "photo.jpeg", { type: "image/jpeg" }),
        key,
        () => {},
      );
      assert.equal(again.messageId, receipt.messageId);
      assert.equal(sent, 1);
      assert.equal(errored, undefined);
      assert.ok(metadata);
      const downloaded = await session.readImage(metadata);
      assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()), bytes);
      await assert.rejects(
        session.readImage(metadata, AbortSignal.abort()),
        /cancelled/,
      );
    } finally {
      session.close();
      closeSecureRoom(room.token);
      deleteRoom(room.token);
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  },
);

test(
  "answer and context receipts work without images and preserve legacy behavior",
  { timeout: 5000 },
  async () => {
    const { WebSocketServer } = await import("ws");
    const { createDaemonChannel, exportPublicKey, generateKeyPair } =
      await import("../src/paseo-e2ee.js");
    const { ANSWER_RECEIPTS_CAPABILITY } =
      await import("../shared/room-protocol.js");
    const { connectSecureRoom } =
      await import("../web/src/secure-room-client.js");
    const hostKeyPair = generateKeyPair();
    const wss = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => wss.once("listening", resolve));
    const address = wss.address();
    assert.ok(typeof address === "object" && address);
    const received = new Map<string, Record<string, unknown>>();
    const requestedContexts: Record<string, unknown>[] = [];
    const serverTasks: Promise<unknown>[] = [];
    wss.on("connection", (ws, req) => {
      const roomId = req.url!.split("/")[3];
      const receipts = roomId === "receipts";
      let seq = 0;
      const transport: import("../src/paseo-e2ee.js").Transport = {
        onmessage: null,
        onclose: null,
        onerror: null,
        send(data) {
          ws.send(
            JSON.stringify({
              v: 2,
              type: typeof data === "string" ? "handshake" : "secure",
              data: Buffer.from(
                typeof data === "string"
                  ? new TextEncoder().encode(data).buffer
                  : data,
              ).toString("base64url"),
            }),
          );
        },
        close(code, reason) {
          ws.close(code, reason);
        },
      };
      ws.on("message", (raw) => {
        const outer = JSON.parse(raw.toString());
        const bytes = Buffer.from(outer.data, "base64url");
        const isBinary = outer.type === "secure";
        transport.onmessage?.({
          data: isBinary ? Uint8Array.from(bytes).buffer : bytes.toString(),
          isBinary,
        });
      });
      const channel = createDaemonChannel(transport, hostKeyPair, {
        onmessage(data) {
          const record = JSON.parse(
            new TextDecoder().decode(data as ArrayBuffer),
          );
          if (record.kind === "join") {
            serverTasks.push(
              send("welcome", {
                room: {},
                ...(receipts
                  ? {
                      capabilities: { [ANSWER_RECEIPTS_CAPABILITY]: true },
                      participant: {
                        id: "test-participant",
                        secret: "s".repeat(43),
                        agentKey: "a".repeat(43),
                      },
                    }
                  : {}),
              }),
            );
          } else if (record.kind === "save_agent_context") {
            requestedContexts.push(record.payload);
            serverTasks.push(
              send("response", {
                requestId: record.payload.requestId,
                ok: record.payload.agentId === "mine",
                code: "context_unavailable",
              }),
            );
          } else {
            received.set(roomId, record.payload);
            serverTasks.push(
              send(
                receipts ? "response" : "stream",
                receipts
                  ? { requestId: record.payload.requestId, ok: true }
                  : {
                      type: "stream",
                      event: {
                        type: "permission_resolved",
                        requestId: "question",
                      },
                    },
              ),
            );
          }
        },
      });
      async function send(kind: string, payload: unknown) {
        const host = await channel;
        const record = {
          v: 2,
          sessionId: roomId,
          seq: ++seq,
          id: String(seq),
          kind,
          payload,
        };
        await host.send(
          new TextEncoder().encode(JSON.stringify(record)).buffer,
        );
      }
    });
    try {
      for (const roomId of ["receipts", "legacy"]) {
        let receivedWelcome!: (
          value: import("../web/src/secure-room-client.js").SecureWelcome,
        ) => void;
        const welcome = new Promise<
          import("../web/src/secure-room-client.js").SecureWelcome
        >((resolve) => {
          receivedWelcome = resolve;
        });
        let resolvedQuestion!: () => void;
        const resolved = new Promise<void>((resolve) => {
          resolvedQuestion = resolve;
        });
        const session = await connectSecureRoom(
          {
            routeId: roomId,
            inviteSecret: "test",
            hostPublicKey: exportPublicKey(hostKeyPair.publicKey),
            relayOrigin: `ws://127.0.0.1:${address.port}`,
          },
          "Guest",
          {
            onWelcome: receivedWelcome,
            onEvent(event) {
              if (
                event.type === "stream" &&
                event.event.type === "permission_resolved"
              )
                resolvedQuestion();
            },
            onClose() {},
            onError() {},
          },
        );
        try {
          const value = await welcome;
          assert.equal(value.images, false);
          assert.equal(value.collaboration, undefined);
          await assert.rejects(
            session.askAgent("agent", "Are you available?"),
            /room_agents_unsupported/,
          );
          await assert.rejects(
            session.stopDiscussion("thread"),
            /room_agents_unsupported/,
          );
          assert.equal(value.answerReceipts, roomId === "receipts");
          assert.equal(
            await session.answer("question", "approve"),
            roomId === "receipts",
          );
          if (roomId === "legacy") await resolved;
          const payload = received.get(roomId);
          assert.ok(payload);
          const { requestId, ...answer } = payload;
          assert.equal(
            typeof requestId,
            roomId === "receipts" ? "string" : "undefined",
          );
          assert.deepEqual(answer, {
            questionId: "question",
            actionId: "approve",
          });
          if (roomId === "legacy") {
            await assert.rejects(
              session.saveAgentContext("mine"),
              /participant_controls_unsupported/,
            );
          } else {
            await session.saveAgentContext("mine");
            await assert.rejects(
              session.saveAgentContext("other"),
              /context_unavailable/,
            );
          }
          assert.deepEqual(
            requestedContexts.map(({ requestId, ...payload }) => {
              assert.equal(typeof requestId, "string");
              return payload;
            }),
            [{ agentId: "mine" }, { agentId: "other" }],
          );
        } finally {
          session.close();
        }
      }
      await Promise.all(serverTasks);
    } finally {
      for (const socket of wss.clients) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  },
);

test("session image cache bounds lazy download concurrency, bytes and URL lifetime", async () => {
  const { RoomImageCache } = await import("../web/src/image-cache.js");
  const create = URL.createObjectURL,
    revoke = URL.revokeObjectURL;
  let next = 0;
  const revoked: string[] = [];
  URL.createObjectURL = () => `blob:test-${++next}`;
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
  };
  let active = 0,
    maxActive = 0;
  const cache = new RoomImageCache({
    readImage: async () => {
      active++;
      maxActive = Math.max(active, maxActive);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return new Blob([new Uint8Array(2 * 1024 * 1024)]);
    },
  });
  try {
    const images = Array.from({ length: 5 }, (_, i) => ({
      id: String(i).repeat(24),
      mimeType: "image/png" as const,
      byteLength: 2 * 1024 * 1024,
      width: 1,
      height: 1,
    }));
    const urls = await Promise.all(images.map((image) => cache.load(image)));
    assert.equal(maxActive, 2);
    assert.equal(new Set(urls).size, 5);
    assert.equal(revoked.length, 1);
    assert.equal(await cache.load(images[4]), urls[4]);
    assert.equal(next, 5);
    cache.close();
    assert.equal(revoked.length, 5);
    await assert.rejects(cache.load(images[0]), /image_unavailable/);
  } finally {
    cache.close();
    URL.createObjectURL = create;
    URL.revokeObjectURL = revoke;
  }
});
