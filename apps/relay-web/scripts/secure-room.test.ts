import { actOnRoomAttention, roomAttentionFor } from "../src/room-attention.js";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { createClientChannel, type Transport } from "../src/paseo-e2ee.js";
import { createRoom, deleteRoom, publicRoomUrl } from "../src/rooms.js";
import {
  closeSecureRoom,
  openSecureRoomSocket,
  roomAgents,
} from "../src/secure-room.js";
import type { RoomSocket } from "../src/relay-client.js";
import { MAX_V2_PAYLOAD_BYTES } from "../src/relay/protocol.js";
import { RoomMembers } from "../src/room-members.js";
import { authorizeHost, openHostRoom } from "../src/host-access.js";
import { RoomAgents } from "../src/room-agents.js";
import { setRoomTranscriptWriter } from "../src/room-transcript.js";
import { consultHost } from "../src/consult-host.js";
import { routeMessage } from "../src/room-routing.js";
import { routePreview, roomRecipients } from "../web/src/recipients.js";
import { parseDialogue } from "../shared/agent-dialogue.js";
import { isRoomAgentCollaboration } from "../shared/room-agents.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

test("room churn preserves connected and agent-owning memberships and never revives a retired credential", () => {
  const members = new RoomMembers();
  const agentOwners = new Set<string>();
  const join = (secret?: string) =>
    members.join("Alex", secret, (id) => agentOwners.has(id));
  const connected = join()!;
  const owner = join()!;
  const retired = join()!;
  const idle = join()!;
  agentOwners.add(owner.id);
  owner.connections = 0;
  idle.connections = 0;
  members.leave(retired);
  for (let i = 0; i < 1024; i++) join()!.connections = 0;
  assert.equal(join(connected.secret), connected);
  assert.equal(join(owner.secret), owner);
  assert.equal(join(retired.secret), null);
  assert.equal(join(idle.secret), null);
  assert.notEqual(join()!.id, idle.id);
});
type SecureRoomDeps = NonNullable<Parameters<typeof openSecureRoomSocket>[4]>;
type AnswerQuestion = Parameters<typeof openSecureRoomSocket>[3];

class MemorySocket implements RoomSocket {
  peer: MemorySocket | null = null;
  private readonly messageHandlers: Array<(data: string) => void> = [];
  private readonly closeHandlers: Array<() => void> = [];
  closed = false;
  closeCode: number | undefined;
  deferCloseHandlers = false;

  send(data: string): void {
    if (!this.closed) this.peer?.receive(data);
  }

  close(code?: number): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCode = code;
    if (!this.deferCloseHandlers) this.flushCloseHandlers();
    if (this.peer && !this.peer.closed) this.peer.close(code);
  }

  flushCloseHandlers(): void {
    for (const handler of this.closeHandlers.splice(0)) handler();
  }

  onClose(handler: () => void): void {
    this.closeHandlers.push(handler);
  }

  onMessage(handler: (data: string) => void): void {
    this.messageHandlers.push(handler);
  }

  private receive(data: string): void {
    for (const handler of this.messageHandlers) handler(data);
  }
}

function socketPair(): [MemorySocket, MemorySocket] {
  const left = new MemorySocket();
  const right = new MemorySocket();
  left.peer = right;
  right.peer = left;
  return [left, right];
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function browserTransport(socket: MemorySocket): Transport {
  const transport: Transport = {
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data) {
      const bytes =
        typeof data === "string" ? encoder.encode(data) : new Uint8Array(data);
      socket.send(
        JSON.stringify({
          v: 2,
          type: typeof data === "string" ? "handshake" : "secure",
          data: base64url(bytes),
        }),
      );
    },
    close(code, reason) {
      void reason;
      socket.close(code);
    },
  };
  socket.onMessage((raw) => {
    const value = JSON.parse(raw) as {
      type: "handshake" | "secure";
      data: string;
    };
    const bytes = Buffer.from(value.data, "base64url");
    transport.onmessage?.({
      data:
        value.type === "handshake"
          ? decoder.decode(bytes)
          : bytes.buffer.slice(
              bytes.byteOffset,
              bytes.byteOffset + bytes.byteLength,
            ),
      isBinary: value.type === "secure",
    });
  });
  socket.onClose(() => transport.onclose?.(1000, "closed"));
  return transport;
}

function decodeAppRecord(data: string | ArrayBuffer): {
  sessionId: string;
  kind: string;
  payload: Record<string, unknown>;
} {
  const raw = typeof data === "string" ? data : decoder.decode(data);
  return JSON.parse(raw) as {
    sessionId: string;
    kind: string;
    payload: Record<string, unknown>;
  };
}

function receivedRecords(): {
  onmessage(data: string | ArrayBuffer): void;
  next(): Promise<ReturnType<typeof decodeAppRecord>>;
} {
  const records: ReturnType<typeof decodeAppRecord>[] = [];
  const waiters: Array<(record: ReturnType<typeof decodeAppRecord>) => void> =
    [];
  return {
    onmessage(data) {
      const record = decodeAppRecord(data);
      const waiter = waiters.shift();
      if (waiter) waiter(record);
      else records.push(record);
    },
    next() {
      const record = records.shift();
      if (record) return Promise.resolve(record);
      return new Promise((resolve) => waiters.push(resolve));
    },
  };
}

function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error("timed out"));
      }
    }, 10);
  });
}

test("a local-only v2 room does not put a relay target in its invite", () => {
  const room = createRoom("agent", "Local-only room");
  try {
    const invite = publicRoomUrl(room, "http://127.0.0.1:3000");
    assert.match(invite, /#v=2&i=/);
    assert.doesNotMatch(invite, /[?&]relay=/);
  } finally {
    deleteRoom(room.token);
  }
});

test("a static client base path is retained without a duplicate slash", () => {
  const room = createRoom("agent", "Pages room", {
    relayOrigin: "wss://relay.example",
  });
  try {
    const url = new URL(
      publicRoomUrl(room, "https://pyratzlabs.github.io/paseo-rooms/"),
    );
    assert.equal(url.pathname, `/paseo-rooms/r/${room.token}`);
    assert.equal(
      new URLSearchParams(url.hash.slice(1)).get("relay"),
      "wss://relay.example",
    );
  } finally {
    deleteRoom(room.token);
  }
});

type TestTimelineEvent = Parameters<
  Parameters<SecureRoomDeps["subscribeAgent"]>[1]
>[0]["event"];

function fakeDependencies(): {
  deps: SecureRoomDeps;
  sentMessages: string[];
  respond(text: string): void;
  publish(event: TestTimelineEvent): void;
} {
  const subscribers = new Set<
    Parameters<SecureRoomDeps["subscribeAgent"]>[1]
  >();
  const sentMessages: string[] = [];
  let respond!: (text: string) => void;
  return {
    sentMessages,
    get respond() {
      return respond;
    },
    publish(event) {
      for (const subscriber of [...subscribers]) {
        switch (event.type) {
          case "subscription_restored":
            subscriber({ agentId: "agent", subscriptionId: "restored", event });
            break;
          case "replacement":
            subscriber({ agentId: "agent", event });
            break;
          case "rewind":
            subscriber({ agentId: "agent", event });
            break;
          case "error":
            subscriber({ agentId: "agent", event });
            break;
          default:
            subscriber({
              agentId: "agent",
              event,
              timestamp: "2026-08-31T00:00:01.000Z",
            });
        }
      }
    },
    deps: {
      agentInfo: async () => ({
        title: "Encrypted room",
        status: "running",
        provider: "paseo",
      }),
      fetchFullHistory: async () => [
        {
          item: { type: "message", text: "previous" },
          timestamp: "2026-08-31T00:00:00.000Z",
        },
      ],
      listRoomQuestions: async () => [],
      reply: async (_, prompt, signal) => {
        sentMessages.push(prompt);
        return new Promise<string>((resolve, reject) => {
          respond = resolve;
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        });
      },
      postToRoom: async (_agentId, text) => {
        sentMessages.push(text);
      },
      subscribeAgent: async (_agentId, handler) => {
        subscribers.add(handler);
        return () => {
          subscribers.delete(handler);
        };
      },
    },
  };
}

test("secure room admits a valid invite and applies encrypted room actions", async () => {
  const room = createRoom("agent", "Test room");
  const [serverSocket, browserSocket] = socketPair();
  const received = receivedRecords();
  const fake = fakeDependencies();
  const answers: Array<{ questionId: string; payload: unknown }> = [];
  const answerQuestion: AnswerQuestion = async (_room, questionId, payload) => {
    answers.push({ questionId, payload });
    return questionId !== "closed-question";
  };

  try {
    const opened = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      serverSocket,
      () => true,
      answerQuestion,
      fake.deps,
    );
    const channel = await createClientChannel(
      browserTransport(browserSocket),
      room.hostPublicKey,
      { onmessage: received.onmessage, onerror() {} },
    );
    assert.equal(await opened, true);

    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind: "join",
          joinAttemptId: "attempt-1",
          inviteSecret: room.inviteSecret,
          displayName: "Alice",
        }),
      ).buffer,
    );

    const welcome = await received.next();
    assert.equal(welcome.kind, "welcome");
    assert.deepEqual(welcome.payload.capabilities, { answerReceipts: true });
    assert.equal(
      (welcome.payload.room as { label?: string }).label,
      "Test room",
    );

    const presence = await received.next();
    assert.equal(presence.kind, "presence");
    assert.equal(presence.payload.type, "presence");
    assert.deepEqual(
      (presence.payload.participants as Array<{ name: string }>).map(
        (participant) => participant.name,
      ),
      ["Host", "Alice"],
    );

    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          sessionId: welcome.sessionId,
          seq: 1,
          id: "message-1",
          kind: "message",
          payload: { message: "hello" },
        }),
      ).buffer,
    );
    await waitFor(() => fake.sentMessages.length === 1);
    assert.deepEqual(fake.sentMessages, ["[Alice]\nhello"]);

    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          sessionId: welcome.sessionId,
          seq: 2,
          id: "answer-1",
          kind: "answer",
          payload: { questionId: "plan-question", actionId: "implement" },
        }),
      ).buffer,
    );
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          sessionId: welcome.sessionId,
          seq: 3,
          id: "prompt-answer-1",
          kind: "answer_prompts",
          payload: {
            questionId: "prompt-question",
            requestId: "accepted-request",
            answers: [
              {
                questionIndex: 0,
                optionLabels: ["Shared room sync"],
                other: "presence",
              },
            ],
          },
        }),
      ).buffer,
    );
    const accepted = await received.next();
    assert.equal(accepted.kind, "response");
    assert.deepEqual(accepted.payload, {
      requestId: "accepted-request",
      ok: false,
      code: "answer_rejected",
    });
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          sessionId: welcome.sessionId,
          seq: 4,
          id: "closed-answer",
          kind: "answer",
          payload: {
            questionId: "closed-question",
            requestId: "rejected-request",
            actionId: "implement",
          },
        }),
      ).buffer,
    );
    const rejected = await received.next();
    assert.deepEqual(answers, []);
    assert.equal(rejected.kind, "response");
    assert.deepEqual(rejected.payload, {
      requestId: "rejected-request",
      ok: false,
      code: "answer_rejected",
    });

    fake.publish({ type: "turn_started", provider: "paseo" });
    const event = await received.next();
    assert.equal(event.kind, "event");
    assert.deepEqual(event.payload, {
      type: "stream",
      event: { type: "turn_started", provider: "paseo" },
      timestamp: "2026-08-31T00:00:01.000Z",
    });
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test("secure room bounds an oversized welcome history without dropping the client", async () => {
  const room = createRoom("agent", "Long history room");
  const [serverSocket, browserSocket] = socketPair();
  const received = receivedRecords();
  const fake = fakeDependencies();
  const originalHistory = Array.from({ length: 8 }, (_, index) => ({
    item: { type: "message", text: `${index}:${"x".repeat(16_000)}` },
    timestamp: "2026-08-31T00:00:00.000Z",
  }));
  fake.deps.fetchFullHistory = async () => originalHistory;

  try {
    const opened = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      serverSocket,
      () => true,
      async () => true,
      fake.deps,
    );
    const channel = await createClientChannel(
      browserTransport(browserSocket),
      room.hostPublicKey,
      { onmessage: received.onmessage, onerror() {} },
    );
    assert.equal(await opened, true);
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind: "join",
          joinAttemptId: "long-history-attempt",
          inviteSecret: room.inviteSecret,
          displayName: "Alice",
        }),
      ).buffer,
    );

    const welcome = await received.next();
    assert.equal(welcome.kind, "welcome");
    assert.equal(welcome.payload.historyTruncated, true);
    const history = welcome.payload.history as Array<unknown>;
    assert.ok(history.length > 0);
    assert.ok(history.length < originalHistory.length);
    assert.equal(serverSocket.closed, false);
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test("reconnecting trims only history that would exceed the encrypted relay limit", async () => {
  const room = createRoom("agent", "Boundary room");
  const { deps } = fakeDependencies();
  const history = ["older", "newest"].map((text) => ({
    item: { type: "message", text },
    timestamp: "2026-08-31T00:00:00.000Z",
  }));
  deps.fetchFullHistory = async () => history;
  const join = (secret?: string) =>
    imageTestGuest(room, deps, "Alice", undefined, true, { secret });
  const wireBytes = ({ channel, welcome }: Awaited<ReturnType<typeof join>>) =>
    channel.outboundWireByteLength(
      encoder.encode(JSON.stringify(welcome)).buffer,
    );

  try {
    const first = await join();
    const { secret } = first.welcome.payload.participant as { secret: string };
    // Calibrate against the real welcome envelope and negotiated encryption.
    history[0].item.text += "x".repeat(MAX_V2_PAYLOAD_BYTES - wireBytes(first));
    first.browser.close();

    const exact = await join(secret);
    assert.equal(wireBytes(exact), MAX_V2_PAYLOAD_BYTES);
    assert.equal(exact.welcome.payload.historyTruncated, undefined);
    exact.browser.close();

    history[0].item.text += "€"; // Still fits in plaintext, three bytes over on the wire.
    const resumed = await join(secret);
    assert.ok(wireBytes(resumed) <= MAX_V2_PAYLOAD_BYTES);
    assert.equal(resumed.welcome.payload.historyTruncated, true);
    assert.deepEqual(resumed.welcome.payload.history, history.slice(1));
    assert.deepEqual(
      resumed.welcome.payload.participant,
      first.welcome.payload.participant,
    );
    assert.equal(resumed.server.closed, false);
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test("Paseo timeline changes reconnect guests to a fresh redacted history without private questions", async () => {
  const room = createRoom("agent", "Replacement room");
  const fake = fakeDependencies();
  const events: TestTimelineEvent[] = [
    { type: "replacement", epoch: "new-epoch" },
    { type: "rewind", epoch: "new-epoch", seq: 4, retireFromSeq: 2 },
    { type: "subscription_restored" },
    { type: "error", error: "lost observation" },
  ];
  try {
    for (const event of events) {
      const text = event.type;
      const [serverSocket, browserSocket] = socketPair();
      const received = receivedRecords();
      fake.deps.fetchFullHistory = async () => [
        {
          item: { type: "message", text },
          timestamp: "2026-09-22T00:00:00.000Z",
        },
        {
          item: {
            type: "tool_call",
            name: "request_user_input",
            status: "completed",
            detail: { type: "plain_text", text: "private host answer" },
          },
          timestamp: "2026-09-22T00:00:01.000Z",
        },
      ];
      const opened = openSecureRoomSocket(
        `/v2/rooms/${room.token}/ws`,
        serverSocket,
        () => true,
        async () => true,
        fake.deps,
      );
      const channel = await createClientChannel(
        browserTransport(browserSocket),
        room.hostPublicKey,
        { onmessage: received.onmessage, onerror() {} },
      );
      assert.equal(await opened, true);
      await channel.send(
        encoder.encode(
          JSON.stringify({
            v: 2,
            kind: "join",
            joinAttemptId: text,
            inviteSecret: room.inviteSecret,
            displayName: "Alice",
          }),
        ).buffer,
      );
      const welcome = await received.next();
      assert.equal(welcome.kind, "welcome");
      assert.deepEqual(welcome.payload.history, [
        {
          item: { type: "message", text },
          timestamp: "2026-09-22T00:00:00.000Z",
        },
        {
          item: {
            type: "tool_call",
            name: "request_user_input",
            status: "completed",
          },
          timestamp: "2026-09-22T00:00:01.000Z",
        },
      ]);
      assert.deepEqual(
        (welcome.payload.room as { questions: unknown[] }).questions,
        [],
      );
      fake.publish(event);
      await waitFor(() => browserSocket.closed);
    }
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test(
  "a guest authenticating during timeline replacement bypasses delayed close callbacks",
  { timeout: 5_000 },
  async () => {
    const room = createRoom("agent", "Replacement during handshake");
    const fake = fakeDependencies();
    const subscribe = fake.deps.subscribeAgent;
    const handlers: Parameters<SecureRoomDeps["subscribeAgent"]>[1][] = [];
    const sockets: MemorySocket[] = [];
    let unsubscribed = 0;
    fake.deps.subscribeAgent = async (agentId, handler) => {
      handlers.push(handler);
      const unsubscribe = await subscribe(agentId, handler);
      return () => {
        unsubscribed++;
        unsubscribe();
      };
    };
    async function connect(displayName: string) {
      const [serverSocket, browserSocket] = socketPair();
      sockets.push(serverSocket);
      const received = receivedRecords();
      const opened = openSecureRoomSocket(
        `/v2/rooms/${room.token}/ws`,
        serverSocket,
        () => true,
        async () => true,
        fake.deps,
      );
      const channel = await createClientChannel(
        browserTransport(browserSocket),
        room.hostPublicKey,
        { onmessage: received.onmessage, onerror() {} },
      );
      assert.equal(await opened, true);
      return {
        serverSocket,
        socket: browserSocket,
        received,
        join: () =>
          channel.send(
            encoder.encode(
              JSON.stringify({
                v: 2,
                kind: "join",
                joinAttemptId: displayName,
                inviteSecret: room.inviteSecret,
                displayName,
              }),
            ).buffer,
          ),
      };
    }
    try {
      const first = await connect("Alice");
      await first.join();
      const oldWelcome = await first.received.next();
      assert.equal(oldWelcome.kind, "welcome");
      const joining = await connect("Sam");
      first.serverSocket.deferCloseHandlers = true;
      fake.publish({ type: "replacement", epoch: "new-epoch" });
      assert.equal(first.socket.closed, true);
      await joining.join();
      const welcome = await joining.received.next();
      assert.equal(welcome.kind, "welcome");
      assert.notEqual(welcome.sessionId, oldWelcome.sessionId);
      assert.equal(unsubscribed, 1);
      assert.equal(handlers.length, 2);

      first.serverSocket.flushCloseHandlers();
      handlers[0]({
        agentId: "agent",
        event: { type: "replacement", epoch: "stale-callback" },
      });
      const next = await connect("Jo");
      await next.join();
      const nextWelcome = await next.received.next();
      assert.equal(nextWelcome.kind, "welcome");
      assert.equal(nextWelcome.sessionId, welcome.sessionId);
      assert.equal(handlers.length, 2);

      assert.equal((await next.received.next()).kind, "presence");
      assert.equal((await joining.received.next()).kind, "presence");
      fake.publish({ type: "turn_started", provider: "paseo" });
      assert.equal((await next.received.next()).kind, "event");
      closeSecureRoom(room.token);
      assert.equal(joining.socket.closed, true);
      assert.equal(next.socket.closed, true);
      assert.equal(unsubscribed, 2);
    } finally {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
      for (const socket of sockets) socket.flushCloseHandlers();
    }
  },
);

test("secure room rejects an encrypted join with the wrong invite", async () => {
  const room = createRoom("agent", "Test room");
  const [serverSocket, browserSocket] = socketPair();
  try {
    const opened = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      serverSocket,
      () => true,
      async () => true,
    );
    const channel = await createClientChannel(
      browserTransport(browserSocket),
      room.hostPublicKey,
      { onmessage() {}, onerror() {} },
    );
    assert.equal(await opened, true);
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind: "join",
          joinAttemptId: "attempt-1",
          inviteSecret: "wrong-secret",
          displayName: "Mallory",
        }),
      ).buffer,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(serverSocket.closed, true);
    assert.equal(browserSocket.closed, true);
  } finally {
    deleteRoom(room.token);
  }
});

test("secure room cleans up a failed subscription before a later join", async () => {
  const room = createRoom("agent", "Test room");
  const [failedServer, failedBrowser] = socketPair();
  const failing = fakeDependencies();
  failing.deps.subscribeAgent = async () => {
    throw new Error("subscription unavailable");
  };
  try {
    const failedOpen = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      failedServer,
      () => true,
      async () => true,
      failing.deps,
    );
    const failedClient = await createClientChannel(
      browserTransport(failedBrowser),
      room.hostPublicKey,
      { onmessage() {}, onerror() {} },
    );
    assert.equal(await failedOpen, true);
    await failedClient.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind: "join",
          joinAttemptId: "failing-subscription",
          inviteSecret: room.inviteSecret,
          displayName: "Alice",
        }),
      ).buffer,
    );
    await waitFor(() => failedServer.closed);

    const [serverSocket, browserSocket] = socketPair();
    const received = receivedRecords();
    const succeeding = fakeDependencies();
    const opened = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      serverSocket,
      () => true,
      async () => true,
      succeeding.deps,
    );
    const channel = await createClientChannel(
      browserTransport(browserSocket),
      room.hostPublicKey,
      { onmessage: received.onmessage, onerror() {} },
    );
    assert.equal(await opened, true);
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind: "join",
          joinAttemptId: "successful-subscription",
          inviteSecret: room.inviteSecret,
          displayName: "Bob",
        }),
      ).buffer,
    );
    assert.equal((await received.next()).kind, "welcome");
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test("secure room retains join replay protection after the last client leaves", async () => {
  const room = createRoom("agent", "Test room");
  const fake = fakeDependencies();
  const join = {
    v: 2,
    kind: "join",
    joinAttemptId: "reused-attempt",
    inviteSecret: room.inviteSecret,
    displayName: "Alice",
  };
  try {
    const [firstServer, firstBrowser] = socketPair();
    const firstOpen = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      firstServer,
      () => true,
      async () => true,
      fake.deps,
    );
    const first = await createClientChannel(
      browserTransport(firstBrowser),
      room.hostPublicKey,
      { onmessage() {}, onerror() {} },
    );
    assert.equal(await firstOpen, true);
    await first.send(encoder.encode(JSON.stringify(join)).buffer);
    await new Promise((resolve) => setTimeout(resolve, 0));
    first.close();
    await waitFor(() => firstServer.closed);

    const [secondServer, secondBrowser] = socketPair();
    const secondOpen = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      secondServer,
      () => true,
      async () => true,
      fake.deps,
    );
    const second = await createClientChannel(
      browserTransport(secondBrowser),
      room.hostPublicKey,
      { onmessage() {}, onerror() {} },
    );
    assert.equal(await secondOpen, true);
    await second.send(encoder.encode(JSON.stringify(join)).buffer);
    await waitFor(() => secondServer.closed);
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test("secure room bounds unauthenticated handshakes per route", async () => {
  const room = createRoom("agent", "Test room");
  const sockets: MemorySocket[] = [];
  const openings: Array<Promise<boolean>> = [];
  try {
    for (let index = 0; index < 8; index++) {
      const [serverSocket] = socketPair();
      sockets.push(serverSocket);
      openings.push(
        openSecureRoomSocket(
          `/v2/rooms/${room.token}/ws`,
          serverSocket,
          () => true,
          async () => true,
        ),
      );
    }
    const [overflow] = socketPair();
    const overflowOpen = openSecureRoomSocket(
      `/v2/rooms/${room.token}/ws`,
      overflow,
      () => true,
      async () => true,
    );
    assert.equal(await overflowOpen, true);
    assert.equal(overflow.closed, true);
    assert.equal(overflow.closeCode, 1013);
  } finally {
    for (const socket of sockets) socket.close();
    await Promise.allSettled(openings);
    deleteRoom(room.token);
  }
});

// Real encrypted-channel integration: the wire, not only store helpers.
async function imageTestGuest(
  room: ReturnType<typeof createRoom>,
  deps: SecureRoomDeps,
  name = "Alice",
  answerQuestion: AnswerQuestion = async () => true,
  roomAgents = false,
  membership?: {
    secret?: string;
    departed?: boolean;
    routing?: boolean;
    conversation?: boolean;
    hostTicket?: string;
  },
  checkRateLimit: () => boolean = () => true,
) {
  const [server, browser] = socketPair(),
    received = receivedRecords();
  const opened = openSecureRoomSocket(
    `/v2/rooms/${room.token}/ws`,
    server,
    checkRateLimit,
    answerQuestion,
    deps,
  );
  const channel = await createClientChannel(
    browserTransport(browser),
    room.hostPublicKey,
    {
      onmessage(data) {
        assert.ok(
          (typeof data === "string"
            ? Buffer.byteLength(data)
            : data.byteLength) <=
            64 * 1024,
        );
        received.onmessage(data);
      },
      onerror() {},
    },
  );
  await opened;
  const random = () => crypto.randomUUID().replaceAll("-", "");
  let seq = 0;
  await channel.send(
    encoder.encode(
      JSON.stringify({
        v: 2,
        kind: "join",
        joinAttemptId: random(),
        inviteSecret: room.inviteSecret,
        displayName: name,
        ...(membership?.secret && { participantSecret: membership.secret }),
        ...(membership?.hostTicket && { hostTicket: membership.hostTicket }),
        capabilities: {
          ...(membership && { participantControls: true }),
          ...(membership?.routing && { routing: true }),
          ...(membership?.conversation && { conversation: true }),
          "room-images-v1": true,
          ...(roomAgents && { roomAgents }),
        },
      }),
    ).buffer,
  );
  const welcome = await received.next();
  assert.equal(
    welcome.kind,
    membership?.departed ? "participant_left" : "welcome",
  );
  async function request(kind: string, payload: Record<string, unknown>) {
    const requestId = random();
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          sessionId: welcome.sessionId,
          seq: ++seq,
          id: random(),
          kind,
          payload: { ...payload, requestId },
        }),
      ).buffer,
    );
    while (true) {
      const record = await received.next();
      if (record.kind === "response" && record.payload.requestId === requestId)
        return record.payload;
    }
  }
  return { server, browser, channel, received, welcome, request };
}

test(
  "any teammate can answer a live technical question, but a host ticket cannot authorize a plan",
  { timeout: 5000 },
  async (t) => {
    const room = createRoom("linked-agent", "Design review", {
      hostName: "Alex",
      relayOrigin: "wss://paseo-rooms.pyratz.com",
    });
    t.after(async () => {
      await closeSecureRoom(room.token);
      deleteRoom(room.token);
    });
    const fake = fakeDependencies();
    const ticket = new URLSearchParams(
      new URL(openHostRoom(room)!).hash.slice(1),
    ).get("hostTicket")!;
    const calls: unknown[] = [];
    const answer: AnswerQuestion = async (_, id, body) => {
      calls.push({ id, body });
      return true;
    };
    const host = await imageTestGuest(room, fake.deps, "Alex", answer, true, {
      routing: true,
      conversation: true,
      hostTicket: ticket,
    });
    const teammate = await imageTestGuest(
      room,
      fake.deps,
      "CTO",
      answer,
      true,
      { routing: true, conversation: true },
    );
    const prompt = {
      header: "Database",
      question: "Which database do we use?",
      options: [{ label: "PostgreSQL" }, { label: "SQLite" }],
    };
    fake.publish({
      type: "permission_requested",
      provider: "claude",
      request: {
        id: "technical",
        kind: "question",
        name: "AskUserQuestion",
        provider: "claude",
        input: { questions: [prompt] },
        metadata: { privateContext: "not in the room" },
      },
    } as TestTimelineEvent);
    for (const viewer of [host, teammate]) {
      let frame;
      do {
        frame = await viewer.received.next();
      } while (frame.kind !== "event");
      assert.match(JSON.stringify(frame.payload), /PostgreSQL/);
      assert.doesNotMatch(
        JSON.stringify(frame.payload),
        /privateContext|not in the room/,
      );
      assert.equal(
        (
          await viewer.request("answer", {
            questionId: "native-plan",
            actionId: "implement",
          })
        ).ok,
        false,
      );
    }
    const answers = [{ questionIndex: 0, optionLabels: ["PostgreSQL"] }];
    assert.ok(
      (
        await teammate.request("answer_prompts", {
          questionId: "technical",
          answers,
        })
      ).ok,
    );
    let event;
    do {
      event = await host.received.next();
    } while (event.kind !== "event");
    assert.deepEqual(event.payload.event, {
      type: "permission_resolved",
      requestId: "technical",
    });
    assert.equal(
      (
        await host.request("answer_prompts", {
          questionId: "technical",
          answers,
        })
      ).ok,
      false,
    );
    assert.deepEqual(calls, [{ id: "technical", body: { answers } }]);
    assert.deepEqual(fake.sentMessages, []);
  },
);

test(
  "host-only messages, long text and older v2 posts use isolated replies and display-only quotes",
  { timeout: 5000 },
  async (t) => {
    const room = createRoom("linked-agent", "Plan");
    const other = createRoom(room.agentId, "Unrelated room");
    const quotes: Array<{ author: string; text: string; id: string }> = [];
    setRoomTranscriptWriter(undefined);
    setRoomTranscriptWriter(async (id, entry) => {
      assert.equal(id, room.agentId);
      quotes.push(entry);
    });
    t.after(async () => {
      setRoomTranscriptWriter(undefined);
      for (const r of [room, other]) {
        await closeSecureRoom(r.token);
        deleteRoom(r.token);
      }
    });
    const { deps } = fakeDependencies();
    delete deps.postToRoom;
    const inputs: string[] = [];
    deps.agentInfo = async () => ({
      provider: "codex",
      status: "running",
      title: null,
    });
    deps.fetchFullHistory = async () => [
      {
        item: {
          type: "plugin",
          kind: "room-message",
          data: { text: "Other link only" },
        },
        timestamp: "2026-07-01T00:00:00Z",
      },
      {
        item: { type: "assistant_message", text: "Shared background" },
        timestamp: "2026-07-01T00:00:01Z",
      },
    ];
    deps.reply = async (provider, prompt) => {
      assert.equal(provider, "codex");
      inputs.push(prompt);
      return "Here is an explanation " + inputs.length;
    };
    const person = await imageTestGuest(room, deps, "CTO", undefined, true, {
      routing: true,
      conversation: true,
    });
    const post = async (message: string, mode = "auto") =>
      person.request("room_message", {
        mode,
        message,
        conversation: true,
        agentIds: [],
        participantIds: [],
        submissionKey: crypto.randomUUID(),
      });
    assert.ok((await post("Human-only content", "people")).ok);
    assert.ok((await post("What should we deploy?")).ok);
    await waitFor(() => quotes.length === 3);
    assert.equal(inputs.length, 1);
    assert.match(inputs[0], /Shared background/);
    assert.match(quotes[0].id, /-people-/);
    assert.deepEqual(
      quotes.slice(1).map((q) => [q.author, q.text]),
      [
        ["CTO", "What should we deploy?"],
        ["Host agent", "Here is an explanation 1"],
      ],
    );
    const long = "Long question " + "x".repeat(4000);
    assert.ok((await post(long)).ok);
    assert.ok(
      (
        await person.request("message", {
          message: "Explain the change",
          submissionKey: crypto.randomUUID(),
        })
      ).ok,
    );
    await waitFor(() => quotes.length === 7);
    assert.deepEqual(
      inputs.map((prompt) => JSON.parse(prompt.split("\n").at(-1)!).text),
      ["What should we deploy?", long, "Explain the change"],
    );
    assert.match(inputs[1], /Here is an explanation 1/);
    assert.equal(inputs[1].split(long).length, 2);
    assert.doesNotMatch(
      JSON.stringify(inputs),
      /Other link only|Human-only content/,
    );
    const visitor = await imageTestGuest(other, deps);
    assert.doesNotMatch(
      JSON.stringify(visitor.welcome),
      /explanation|Long question|Other link only/,
    );
    const rejoin = await imageTestGuest(room, deps);
    assert.match(JSON.stringify(rejoin.welcome), /Here is an explanation 3/);
  },
);

test("named host has one roster entry, native and browser attribution, and ticket-only rights", async (t) => {
  const room = createRoom("host", "Test", {
    hostName: "Zoé",
    relayOrigin: "wss://paseo-rooms.pyratz.com",
  });
  t.after(() => {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  });
  const { deps } = fakeDependencies();
  deps.fetchFullHistory = async () => [
    {
      item: { type: "user_message", text: "From native chat" },
      timestamp: "2026-08-31T00:00:00.000Z",
    },
  ];
  const launch = new URLSearchParams(
    new URL(openHostRoom(room)!).hash.slice(1),
  );
  assert.equal(launch.get("namedHost"), "1");
  const hostTicket = launch.get("hostTicket")!;
  const join = (name: string, secret?: string) =>
    imageTestGuest(room, deps, name, undefined, true, {
      hostTicket,
      routing: true,
      conversation: true,
      secret,
    });
  const host = await join("Host");
  const welcome = host.welcome.payload;
  const identity = welcome.participant as { id: string; secret: string };
  const hostRow = { id: "host", role: "host", name: "Zoé" };
  assert.deepEqual(welcome.participants, [hostRow]);
  assert.deepEqual(welcome.hostApprovals, []);
  assert.equal((welcome.room as { hostName: string }).hostName, "Zoé");
  assert.equal(
    (welcome.history as { item: { hostName: string } }[])[0].item.hostName,
    "Zoé",
  );
  const guest = await join("ZOÉ");
  const guestId = (guest.welcome.payload.participant as { id: string }).id;
  assert.equal(guest.welcome.payload.hostApprovals, undefined);
  assert.deepEqual(guest.welcome.payload.participants, [
    hostRow,
    { id: guestId, role: "collaborator", name: "ZOÉ (guest)" },
  ]);
  for (const browser of [host, guest]) {
    assert.ok(
      (
        await browser.request("room_message", {
          conversation: true,
          mode: "people",
          message: "Hello",
          agentIds: [],
          participantIds: [],
          submissionKey: crypto.randomUUID(),
        })
      ).ok,
    );
  }
  assert.deepEqual(
    roomAgents(room)
      .snapshot(true)
      .threads?.map((t) => [t.author, t.authorId]),
    [
      ["Zoé", identity.id],
      ["ZOÉ (guest)", guestId],
    ],
  );
  const reconnect = await join("Different", identity.secret);
  assert.deepEqual(reconnect.welcome.payload.hostApprovals, []);
  assert.deepEqual(
    reconnect.welcome.payload.participants,
    guest.welcome.payload.participants,
  );
});

test("private host launch expires, cannot transfer rooms, and requires membership for reconnect", (t) => {
  const options = { relayOrigin: "wss://paseo-rooms.pyratz.com" };
  const room = createRoom("host", "Test", options);
  const other = createRoom("host", "Other", options);
  t.after(() => {
    deleteRoom(room.token);
    deleteRoom(other.token);
  });
  const member = new RoomMembers().join("Robin", undefined, () => false)!;
  const ticket = () =>
    new URLSearchParams(new URL(openHostRoom(room)!).hash.slice(1)).get(
      "hostTicket",
    )!;
  const first = ticket();
  assert.equal(authorizeHost(other, member, first), false);
  assert.equal(authorizeHost(room, member, room.inviteSecret), false);
  assert.equal(authorizeHost(room, member, member.agentKey), false);
  assert.equal(authorizeHost(room, member, first), true);
  assert.equal(authorizeHost(other, member, first), false);
  const expired = ticket();
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 90_001);
  assert.equal(authorizeHost(room, member, expired), false);
  assert.equal(authorizeHost(room, member, first), true);
  member.left = true;
  assert.equal(authorizeHost(room, member, first), false);
});

test(
  "only the privately launched tab can approve agents and trust belongs to an exact membership",
  { timeout: 5000 },
  async (t) => {
    const room = createRoom("host", "Test", {
      relayOrigin: "wss://paseo-rooms.pyratz.com",
    });
    t.after(() => {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    });
    const { deps } = fakeDependencies();
    const hostTicket = new URLSearchParams(
      new URL(openHostRoom(room)!).hash.slice(1),
    ).get("hostTicket")!;
    const join = (options = {}) =>
      imageTestGuest(room, deps, "Host", undefined, true, options);
    const host = await join({ hostTicket });
    const identity = host.welcome.payload.participant as {
      id: string;
      secret: string;
    };
    assert.deepEqual(host.welcome.payload.hostApprovals, []);
    const guest = await join({ hostTicket });
    const sibling = await join({ secret: identity.secret });
    assert.equal(guest.welcome.payload.hostApprovals, undefined);
    assert.equal(sibling.welcome.payload.hostApprovals, undefined);
    const ownerId = (guest.welcome.payload.participant as { id: string }).id;
    const roster = roomAgents(room);
    const add = (member?: string) =>
      roster.register(
        crypto.randomUUID(),
        "Agent",
        "Host",
        () => {},
        () => {},
        member,
      );
    const first = add(ownerId);
    let event;
    do event = await host.received.next();
    while (event.kind !== "host_approvals");
    assert.deepEqual(event.payload, [
      { id: first.id, name: "Agent", ownerName: "Host", owner: "unknown" },
    ]);
    // Neither the guest invitation, name "Host", copied ticket nor membership
    // alone grants approval. Even knowing the pairing code is insufficient.
    const decision = {
      agentId: first.id,
      approve: true,
      code: first.pairingCode,
    };
    for (const browser of [guest, sibling]) {
      assert.equal(
        (await browser.request("host_decision", decision)).ok,
        false,
      );
      assert.equal(
        (
          await browser.request("host_decision", {
            ...decision,
            approve: false,
          })
        ).ok,
        false,
      );
    }
    const decide = async (id: string, approve: boolean, code?: string) =>
      (await host.request("host_decision", { agentId: id, approve, code })).ok;
    assert.equal(await decide(first.id, true), false);
    assert.equal(
      await decide(
        first.id,
        true,
        first.pairingCode === "000000" ? "999999" : "000000",
      ),
      false,
    );
    assert.equal(await decide(first.id, true, first.pairingCode), true);
    assert.equal(await decide(first.id, false), false); // stale decline cannot remove an approved agent
    roster.remove(first.id);
    const another = add(ownerId);
    assert.equal(await decide(another.id, true), true);
    const mine = add(identity.id);
    assert.equal(await decide(mine.id, true), true);
    const legacy = add();
    assert.equal(await decide(legacy.id, true), false);
    assert.equal(await decide(legacy.id, false), true);
    const stranger = await join();
    const different = add(
      (stranger.welcome.payload.participant as { id: string }).id,
    );
    assert.equal(await decide(different.id, true), false);
    host.browser.close();
    const resumed = await join({ secret: identity.secret, hostTicket });
    assert.deepEqual(resumed.welcome.payload.hostApprovals, [
      { id: different.id, name: "Agent", ownerName: "Host", owner: "unknown" },
    ]);
    assert.equal(
      (
        await resumed.request("host_decision", {
          agentId: different.id,
          approve: false,
        })
      ).ok,
      true,
    );
  },
);

test("people posts have rolling member, room and host alert limits independent of agent requests", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const agents = new RoomAgents(() => {});
  const members = new RoomMembers();
  const join = (secret?: string) => members.join("Alex", secret, () => false)!;
  const alex = join();
  let agentChecks = 0;
  let alerts = 0;
  const first = crypto.randomUUID();
  const send = (
    member = alex,
    options: Record<string, unknown> = {},
    room = agents,
  ) =>
    routeMessage(
      room,
      member,
      [{ id: "host", name: "Host", role: "host" }],
      {
        mode: "people",
        message: "Ready",
        submissionKey: crypto.randomUUID(),
        participantIds: [],
        agentIds: [],
        ...options,
      },
      () => ++agentChecks <= 1,
      async () => {},
      () => alerts++,
    );
  const receipt = await send(alex, { submissionKey: first });
  t.mock.timers.tick(1_000);
  const ping = { mode: "direct", participantIds: ["host"] };
  for (let i = 0; i < 10; i++) await send(alex, ping);
  await assert.rejects(send(alex, ping), /rate_limited/);
  await assert.rejects(
    send(alex, { ...ping, agentIds: ["host-agent"] }),
    /rate_limited/,
  );
  assert.equal(alerts, 10);
  for (let i = 0; i < 9; i++) await send();
  assert.equal(await send(alex, { submissionKey: first }), receipt);
  await assert.rejects(send(join(alex.secret)), /rate_limited/);
  for (const other of [join(), join()]) {
    for (let i = 0; i < 20; i++) await send(other);
  }
  const newcomer = join();
  await assert.rejects(send(newcomer), /rate_limited/);
  await send(alex, ping, new RoomAgents(() => {}));
  assert.equal(alerts, 11);
  assert.equal(agentChecks, 0);
  await send(alex, { mode: "auto", message: "Who is next?" });
  await assert.rejects(
    send(alex, { mode: "direct", agentIds: ["host-agent"] }),
    /rate_limited/,
  );
  t.mock.timers.tick(58_999);
  await assert.rejects(send(newcomer), /rate_limited/);
  t.mock.timers.tick(1);
  await send(alex);
  await assert.rejects(send(newcomer), /rate_limited/);
  t.mock.timers.tick(1_000);
  await send(newcomer, ping);
  assert.equal(alerts, 12);
  assert.equal(agentChecks, 2);
});

test(
  "encrypted FYIs and busy recipients leave the agent allowance available",
  { timeout: 8000 },
  async () => {
    const room = createRoom("app", "Busy team");
    const fake = fakeDependencies();
    const admin = roomAgents(room);
    let checks = 0;
    try {
      const guest = await imageTestGuest(
        room,
        fake.deps,
        "Alex",
        undefined,
        true,
        { routing: true },
        () => ++checks <= 10,
      );
      const send = (message: string, agentIds: string[] = []) =>
        guest.request("room_message", {
          message,
          mode: agentIds.length ? "direct" : "auto",
          agentIds,
          participantIds: [],
          submissionKey: crypto.randomUUID(),
        });
      const launch = crypto.randomUUID(),
        billing = crypto.randomUUID();
      for (const [id, name] of [
        [launch, "Launch"],
        [billing, "Billing"],
      ]) {
        admin.register(
          id,
          name,
          "Maya",
          () => {},
          () => {},
        );
        admin.approve(id);
      }
      for (let i = 0; i < 10; i++) assert.ok((await send("FYI update")).ok);
      assert.ok((await send("When is launch?")).ok);
      assert.ok(admin.isBusy(launch));
      assert.equal((await send("Date?", [billing, launch])).code, "agent_busy");
      assert.equal(
        (
          await guest.request("ask_agent", {
            text: "Date?",
            agentId: billing,
            partnerId: launch,
          })
        ).code,
        "agent_busy",
      );
      assert.equal(checks, 1);
      assert.equal(admin.isBusy(billing), false);
      assert.equal(admin.snapshot(true).threads?.length, 11);
      for (let i = 0; i < 9; i++) assert.ok((await send("Next?")).ok);
      assert.equal((await send("Date?", [billing])).code, "rate_limited");
      assert.equal(admin.isBusy(billing), false);
      assert.equal((await send("Next?")).code, "rate_limited");
      assert.ok((await send("Thanks!")).ok);
      assert.equal(fake.sentMessages.length, 9);
      assert.equal(checks, 12);
    } finally {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "routing is opt-in, idempotent and keeps people chat out of the host session",
  { timeout: 8000 },
  async () => {
    const room = createRoom("app", "Team review");
    const fake = fakeDependencies();
    const admin = roomAgents(room);
    try {
      const join = (name: string) =>
        imageTestGuest(room, fake.deps, name, undefined, true, {
          routing: true,
        });
      const maya = await join("Maya"),
        leo = await join("Leo");
      const mayaId = (maya.welcome.payload.participant as { id: string }).id;
      const act = (body: Record<string, unknown>) =>
        leo.request("room_message", {
          agentIds: [],
          participantIds: [],
          mode: "auto",
          submissionKey: crypto.randomUUID(),
          ...body,
        });
      const request = {
        mode: "direct",
        participantIds: [mayaId],
        message: "@Maya Can you help?",
        submissionKey: crypto.randomUUID(),
      };
      const sent = await act(request);
      assert.ok(sent.ok);
      assert.deepEqual((await act(request)).value, sent.value);
      assert.equal(
        (await act({ ...request, message: "Edited" })).code,
        "submission_changed",
      );
      assert.equal(admin.snapshot(true).threads?.length, 1);
      assert.deepEqual(admin.snapshot(true).threads?.[0].participantIds, [
        mayaId,
      ]);
      assert.equal((await act({ message: "Thanks! 👍" })).ok, true);
      assert.equal((await act({ message: "Hello", mode: "people" })).ok, true);
      assert.equal(
        (
          await act({
            message: "@Host Help?",
            mode: "direct",
            participantIds: ["host"],
          })
        ).ok,
        true,
      );
      assert.equal(roomAttentionFor(room.agentId).length, 1);
      assert.deepEqual(fake.sentMessages, []);
      const launch = crypto.randomUUID();
      const questions: string[] = [];
      admin.register(
        launch,
        "Launch",
        "Maya",
        (kind, payload) => {
          if (kind === "agent_question")
            questions.push((payload as { text: string }).text);
        },
        () => {},
        mayaId,
      );
      admin.approve(launch);
      const agentAsk = {
        mode: "direct",
        agentIds: [launch],
        message: "@Launch, Which date?",
      };
      assert.ok((await act(agentAsk)).ok);
      assert.deepEqual(questions, ["Which date?"]);
      const toggle = { agentId: launch, paused: true };
      assert.equal((await leo.request("pause_my_agent", toggle)).ok, false);
      assert.ok((await maya.request("pause_my_agent", toggle)).ok);
      assert.equal(admin.snapshot(true).threads?.at(-1)?.status, "closed");
      assert.equal((await act(agentAsk)).code, "agent_unavailable");
      assert.ok(
        (await maya.request("pause_my_agent", { ...toggle, paused: false })).ok,
      );
      admin.setPaused(true);
      assert.equal((await act(agentAsk)).code, "agent_paused");
      assert.ok((await act({ message: "Are you there?" })).ok);
      assert.deepEqual(fake.sentMessages, []);
      admin.setPaused(false);
      const fallback = {
        message: "How are we doing?",
        submissionKey: crypto.randomUUID(),
      };
      assert.ok((await act(fallback)).ok);
      assert.ok((await act(fallback)).ok);
      assert.deepEqual(fake.sentMessages, ["[Leo]\nHow are we doing?"]);
      assert.ok((await act(agentAsk)).ok);
      const last = admin.snapshot().exchanges.at(-1)!;
      assert.ok(
        (
          await leo.request("stop_discussion", {
            discussionId: last.discussionId,
          })
        ).ok,
      );
      assert.equal(admin.reply(launch, last.id, "late", false), false);
      assert.ok((await leo.request("leave_room", {})).ok);
    } finally {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "participants remove only their own agents and explicit departure revokes bound invitations across reconnects",
  { timeout: 8000 },
  async () => {
    const room = createRoom("membership", "Launch");
    const otherRoom = createRoom("membership", "Other room");
    const fake = fakeDependencies();
    const join = (options?: { secret?: string; departed?: boolean }) =>
      imageTestGuest(
        room,
        fake.deps,
        "Alex",
        async () => true,
        true,
        options ?? {},
      );
    const membershipOf = (guest: Awaited<ReturnType<typeof join>>) =>
      guest.welcome.payload.participant as {
        id: string;
        secret: string;
        agentKey: string;
      };
    const waitRecord = async (
      records: ReturnType<typeof receivedRecords>,
      kind: string,
    ) => {
      let record;
      do record = await records.next();
      while (record.kind !== kind);
      return record.payload;
    };
    async function attach(
      agentKey: string,
      accepted = true,
      target = room,
      includeOwner = true,
    ) {
      const [server, browser] = socketPair(),
        records = receivedRecords();
      const opened = openSecureRoomSocket(
        `/v2/rooms/${target.token}/ws`,
        server,
        () => true,
        async () => false,
        fake.deps,
      );
      const channel = await createClientChannel(
        browserTransport(browser),
        target.hostPublicKey,
        {
          onmessage: records.onmessage,
          onerror() {},
        },
      );
      await opened;
      await channel.send(
        encoder.encode(
          JSON.stringify({
            v: 2,
            kind: "join_agent",
            displayName: "Billing",
            ownerName: "Impersonated owner",
            inviteSecret: agentKey,
            ...(includeOwner && { ownerKey: agentKey }),
            joinAttemptId: crypto.randomUUID(),
          }),
        ).buffer,
      );
      if (!accepted) {
        await waitFor(() => browser.closed);
        return { id: "", browser };
      }
      const welcome = await waitRecord(records, "agent_welcome");
      return { id: welcome.agentId as string, browser };
    }

    try {
      const owner = await join(),
        other = await join();
      const original = membershipOf(owner),
        stranger = membershipOf(other);
      assert.notEqual(stranger.id, original.id);
      assert.notEqual(stranger.secret, original.secret);
      assert.ok(
        (owner.welcome.payload.participants as { id: string }[]).some(
          (p) => p.id === original.id,
        ),
      );
      await attach(original.agentKey, false, otherRoom);
      await attach(original.agentKey, false, room, false);
      const first = await attach(original.agentKey);
      await attach(original.agentKey, false);
      const owned = await waitRecord(owner.received, "collaboration");
      assert.deepEqual(owned.ownedAgents, [
        { id: first.id, name: "Billing", status: "pending" },
      ]);
      assert.notEqual(owned.agentKey, original.agentKey);
      const bystander = await waitRecord(other.received, "collaboration");
      assert.deepEqual(bystander.ownedAgents, []);
      assert.equal(bystander.agentKey, stranger.agentKey);
      assert.equal(roomAgents(room).registrations()[0].ownerName, "Alex");
      assert.equal(
        (await other.request("remove_my_agent", { agentId: first.id })).ok,
        false,
      );
      const second = await attach(owned.agentKey as string);
      roomAgents(room).approve(first.id);
      roomAgents(room).ask(first.id, "When?", "Host");
      owner.channel.close();
      const restored = await join({ secret: original.secret });
      assert.equal(membershipOf(restored).id, original.id);
      const snapshot = restored.welcome.payload.collaboration as {
        ownedAgents: { id: string; status: string }[];
      };
      assert.deepEqual(
        snapshot.ownedAgents.map(({ id, status }) => [id, status]),
        [
          [first.id, "approved"],
          [second.id, "pending"],
        ],
      );
      assert.equal(
        (await restored.request("remove_my_agent", { agentId: first.id })).ok,
        true,
      );
      assert.ok(first.browser.closed);
      assert.equal(
        roomAgents(room).snapshot().exchanges.at(-1)?.status,
        "closed",
      );
      assert.equal(second.browser.closed, false);
      const sibling = await join({ secret: original.secret });
      const lastKey = membershipOf(sibling).agentKey;
      const third = await attach(lastKey);
      roomAgents(room).approve(third.id);
      const ownByOther = await attach(stranger.agentKey);
      assert.equal((await restored.request("leave_room", {})).ok, true);
      await waitRecord(sibling.received, "participant_left");
      assert.ok(second.browser.closed && third.browser.closed);
      assert.equal(ownByOther.browser.closed, false);
      assert.equal(other.browser.closed, false);
      assert.deepEqual(
        roomAgents(room)
          .registrations()
          .map((r) => r.id),
        [ownByOther.id],
      );
      await attach(lastKey, false);
      await join({ secret: original.secret, departed: true });
      const fresh = await join();
      assert.notEqual(membershipOf(fresh).id, original.id);
      assert.deepEqual(
        (fresh.welcome.payload.collaboration as { ownedAgents: unknown[] })
          .ownedAgents,
        [],
      );
    } finally {
      closeSecureRoom(room.token);
      closeSecureRoom(otherRoom.token);
      deleteRoom(room.token);
      deleteRoom(otherRoom.token);
    }
  },
);

test("accepted host mentions target its chat exactly once across retries", async () => {
  const agentId = "host-attention";
  const room = createRoom(agentId, "Launch room");
  try {
    const fake = fakeDependencies();
    const guest = await imageTestGuest(room, fake.deps, "Alice");
    const payload = {
      message: "@Host please confirm the date",
      submissionKey: "mention-submission",
    };
    await guest.request("message", payload);
    const [mention] = roomAttentionFor(agentId);
    assert.ok(mention && mention.kind === "mention");
    assert.equal(mention.text, payload.message);
    await assert.rejects(
      actOnRoomAttention("other-agent", mention.id, { action: "dismiss" }),
    );
    await guest.request("message", payload);
    assert.deepEqual(roomAttentionFor(agentId), [mention]);
    assert.deepEqual(fake.sentMessages, ["[Alice]\n" + payload.message]);
    await actOnRoomAttention(agentId, mention.id, { action: "dismiss" });
    await guest.request("message", {
      message: "support@host.example",
      submissionKey: "mention-elsewhere",
    });
    assert.deepEqual(roomAttentionFor(agentId), []);
    guest.channel.close();
  } finally {
    closeSecureRoom(room.token);
    deleteRoom(room.token);
  }
});

test(
  "two encrypted guests share byte-exact image-only chat messages, lazy reads and zero-viewer reconnect",
  { timeout: 5000 },
  async () => {
    const room = createRoom("agent", "images"),
      fake = fakeDependencies();
    const fs = await import("node:fs");
    const bytes = fs.readFileSync(
      new URL("./fixtures/room-images/fixture.png", import.meta.url),
    );
    let sends = 0;
    fake.deps.fetchFullHistory = async () => [];
    delete fake.deps.postToRoom;
    fake.deps.reply = async (_provider, prompt, signal, images) => {
      assert.ok(signal instanceof AbortSignal);
      sends++;
      assert.equal(JSON.parse(prompt.split("\n").at(-1)!).text, "");
      assert.deepEqual(Buffer.from(images![0].data, "base64"), bytes);
      return "Image received.";
    };
    try {
      const alice = await imageTestGuest(room, fake.deps),
        bob = await imageTestGuest(room, fake.deps, "Bob");
      const start = await alice.request("image_begin", {
        mimeType: "image/png",
        byteLength: bytes.length,
      });
      assert.equal(start.ok, true);
      const auth = start.value as Record<string, unknown>;
      assert.equal((await bob.request("image_finish", auth)).ok, false);
      assert.equal(
        (
          await alice.request("image_chunk", {
            ...auth,
            offset: 0,
            data: bytes.toString("base64"),
          })
        ).ok,
        true,
      );
      const finish = await alice.request("image_finish", auth);
      assert.equal(finish.ok, true);
      const metadata = (finish.value as { image: { id: string } }).image;
      const key = crypto.randomUUID().replaceAll("-", "");
      const payload = { ...auth, message: "", submissionKey: key };
      const sent = await alice.request("message", payload);
      assert.equal((sent.value as { status: string }).status, "accepted");
      assert.equal(sends, 1);
      assert.equal((await alice.request("message", payload)).ok, true);
      assert.equal(sends, 1);
      const downloaded = await bob.request("image_read", {
        imageId: metadata.id,
        offset: 0,
      });
      assert.deepEqual(
        Buffer.from((downloaded.value as { data: string }).data, "base64"),
        bytes,
      );
      alice.channel.close();
      bob.channel.close();
      const rejoined = await imageTestGuest(room, fake.deps, "Again");
      const snapshot = rejoined.welcome.payload.history as Array<{
        item: { roomImages?: Array<{ id: string }> };
      }>;
      assert.equal(snapshot[0].item.roomImages?.[0].id, metadata.id);
      assert.match(JSON.stringify(snapshot), /Image received\./);
      assert.equal(
        (await rejoined.request("submission_status", { submissionKey: key }))
          .ok,
        true,
      );
      assert.deepEqual(
        Buffer.from(
          (
            (
              await rejoined.request("image_read", {
                imageId: metadata.id,
                offset: 0,
              })
            ).value as { data: string }
          ).data,
          "base64",
        ),
        bytes,
      );
      // Host output respects real transport pressure even when the application
      // channel send itself resolves immediately.
      Object.defineProperty(rejoined.server, "bufferedAmount", {
        value: 300 * 1024,
      });
      void rejoined.request("image_read", { imageId: metadata.id, offset: 0 });
      await waitFor(() => rejoined.server.closed);
    } finally {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "joining clients share a subscription and unsubscribe after disconnect during a delayed subscription",
  { timeout: 5000 },
  async () => {
    const room = createRoom("agent", "slow join"),
      fake = fakeDependencies();
    const subscribe = fake.deps.subscribeAgent;
    let subscribed = 0,
      unsubscribed = 0,
      finish!: () => void;
    fake.deps.subscribeAgent = async () => {
      subscribed++;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return () => {
        unsubscribed++;
      };
    };
    const channels: Awaited<ReturnType<typeof createClientChannel>>[] = [];
    try {
      for (let i = 0; i < 2; i++) {
        const [server, browser] = socketPair();
        const opened = openSecureRoomSocket(
          `/v2/rooms/${room.token}/ws`,
          server,
          () => true,
          async () => true,
          fake.deps,
        );
        const channel = await createClientChannel(
          browserTransport(browser),
          room.hostPublicKey,
          { onerror() {} },
        );
        await opened;
        channels.push(channel);
        await channel.send(
          encoder.encode(
            JSON.stringify({
              v: 2,
              kind: "join",
              joinAttemptId: crypto.randomUUID(),
              inviteSecret: room.inviteSecret,
              displayName: "Guest",
            }),
          ).buffer,
        );
      }
      await waitFor(() => subscribed === 1);
      for (const channel of channels) channel.close();
      assert.equal(subscribed, 1);
      fake.deps.subscribeAgent = subscribe;
      const next = await imageTestGuest(room, fake.deps);
      assert.equal(next.welcome.kind, "welcome");
      finish();
      await waitFor(() => unsubscribed === 1);
      assert.equal((await next.received.next()).kind, "presence");
      fake.publish({ type: "turn_started", provider: "paseo" });
      assert.equal((await next.received.next()).kind, "event");
      next.channel.close();
    } finally {
      finish?.();
      for (const channel of channels) channel.close();
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "failed admission settles queued work and never exhausts the global input budget",
  { timeout: 8000 },
  async () => {
    const room = createRoom("agent", "cancel joins"),
      fake = fakeDependencies();
    let snapshotStarted = 0;
    const pending: Array<() => void> = [];
    fake.deps.agentInfo = async () => {
      snapshotStarted++;
      await new Promise<void>((resolve) => pending.push(resolve));
      return null;
    };
    try {
      for (let i = 0; i < 40; i++) {
        const [server, browser] = socketPair();
        const opened = openSecureRoomSocket(
          `/v2/rooms/${room.token}/ws`,
          server,
          () => true,
          async () => true,
          fake.deps,
        );
        const channel = await createClientChannel(
          browserTransport(browser),
          room.hostPublicKey,
          { onerror() {} },
        );
        await opened;
        await channel.send(
          encoder.encode(
            JSON.stringify({
              v: 2,
              kind: "join",
              joinAttemptId: crypto.randomUUID(),
              inviteSecret: room.inviteSecret,
              displayName: "Guest",
            }),
          ).buffer,
        );
        await waitFor(() => snapshotStarted === i + 1);
        for (let seq = 1; seq <= 4; seq++)
          await channel.send(
            encoder.encode(
              JSON.stringify({
                v: 2,
                sessionId: "not-yet-known",
                seq,
                id: crypto.randomUUID(),
                kind: "message",
                payload: { message: "never sent" },
              }),
            ).buffer,
          );
        channel.close();
        pending.shift()?.();
      }
      fake.deps.agentInfo = async () => null;
      const next = await imageTestGuest(room, fake.deps);
      const reply = await next.request("submission_status", {
        submissionKey: crypto.randomUUID().replaceAll("-", ""),
      });
      assert.equal(reply.code, "submission_missing");
      assert.equal(next.server.closed, false);
      next.channel.close();
      assert.equal(fake.sentMessages.length, 0);
    } finally {
      for (const finish of pending) finish();
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "host rejects pipelined work beyond the bound while another encrypted room remains usable",
  { timeout: 8000 },
  async () => {
    const room = createRoom("agent", "flood"),
      other = createRoom("other", "healthy"),
      fake = fakeDependencies();
    let release!: () => void;
    let started = false;
    const [server, browser] = socketPair(),
      received = receivedRecords();
    try {
      const opened = openSecureRoomSocket(
        `/v2/rooms/${room.token}/ws`,
        server,
        () => true,
        async () => false,
        {
          ...fake.deps,
          postToRoom: async () => {
            started = true;
            await new Promise<void>((resolve) => {
              release = resolve;
            });
          },
        },
      );
      const channel = await createClientChannel(
        browserTransport(browser),
        room.hostPublicKey,
        { onmessage: received.onmessage, onerror() {} },
      );
      await opened;
      await channel.send(
        encoder.encode(
          JSON.stringify({
            v: 2,
            kind: "join",
            joinAttemptId: crypto.randomUUID(),
            inviteSecret: room.inviteSecret,
            displayName: "Flood",
          }),
        ).buffer,
      );
      const welcome = await received.next();
      const record = (seq: number) =>
        encoder.encode(
          JSON.stringify({
            v: 2,
            sessionId: welcome.sessionId,
            seq,
            id: crypto.randomUUID(),
            kind: "message",
            payload: { message: "Queued post" },
          }),
        ).buffer;
      await channel.send(record(1));
      await waitFor(() => started);
      await Promise.allSettled(
        Array.from({ length: 1001 }, (_, i) => channel.send(record(i + 2))),
      );
      await waitFor(() => server.closed);
      release();
      const healthy = await imageTestGuest(other, fakeDependencies().deps);
      assert.equal(healthy.server.closed, false);
      healthy.channel.close();
    } finally {
      release?.();
      closeSecureRoom(room.token);
      closeSecureRoom(other.token);
      deleteRoom(room.token);
      deleteRoom(other.token);
    }
  },
);

test(
  "welcome precedes buffered live events and post-welcome requests while snapshot overlap deduplicates exact IDs",
  { timeout: 5000 },
  async () => {
    const room = createRoom("agent", "snapshot overlap"),
      fake = fakeDependencies(),
      received = receivedRecords();
    let subscriber: Parameters<SecureRoomDeps["subscribeAgent"]>[1] | undefined;
    let release!: () => void;
    let snapshot = false;
    const item = (messageId: string) => ({
      type: "user_message" as const,
      text: `[Alice]\n${messageId}`,
      messageId,
      clientMessageId: messageId,
    });
    const publish = (messageId: string) =>
      subscriber?.({
        agentId: "agent",
        timestamp: "2026-10-26T00:00:00Z",
        event: { type: "timeline", provider: "mock", item: item(messageId) },
      });
    fake.deps.subscribeAgent = async (_id, handler) => {
      subscriber = handler;
      return () => {};
    };
    fake.deps.fetchFullHistory = async () => {
      snapshot = true;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return [{ item: item("first"), timestamp: "2026-10-26T00:00:00Z" }];
    };
    const [server, browser] = socketPair();
    let channel: Awaited<ReturnType<typeof createClientChannel>>;
    try {
      const opened = openSecureRoomSocket(
        `/v2/rooms/${room.token}/ws`,
        server,
        () => true,
        async () => true,
        fake.deps,
      );
      channel = await createClientChannel(
        browserTransport(browser),
        room.hostPublicKey,
        {
          onmessage(data) {
            const record = decodeAppRecord(data);
            received.onmessage(data);
            if (record.kind === "welcome") {
              // A normal client can issue its first request directly from onWelcome.
              void channel.send(
                encoder.encode(
                  JSON.stringify({
                    v: 2,
                    sessionId: record.sessionId,
                    seq: 1,
                    id: crypto.randomUUID(),
                    kind: "submission_status",
                    payload: {
                      requestId: "q".repeat(24),
                      submissionKey: "s".repeat(24),
                    },
                  }),
                ).buffer,
              );
              publish("third");
            }
          },
          onerror() {},
        },
      );
      await opened;
      await channel.send(
        encoder.encode(
          JSON.stringify({
            v: 2,
            kind: "join",
            joinAttemptId: crypto.randomUUID(),
            inviteSecret: room.inviteSecret,
            displayName: "Alice",
            capabilities: {
              "room-images-v1": true,
            },
          }),
        ).buffer,
      );
      await waitFor(() => snapshot);
      publish("first");
      publish("second");
      release();
      const welcome = await received.next();
      assert.equal(welcome.kind, "welcome");
      const { projectTimeline, projectStream, appendLiveItem } =
        await import("../web/src/timeline.js");
      let projected = projectTimeline(welcome.payload.history as never);
      const ids: string[] = [];
      let response = false;
      while (ids.length < 3 || !response) {
        const record = await received.next();
        if (record.kind === "response") {
          response = true;
          assert.equal(record.payload.code, "submission_missing");
        }
        if (record.kind === "event") {
          const event = record.payload
            .event as import("../web/src/api.js").StreamEvent;
          if (event.type === "timeline") {
            ids.push(event.item.messageId!);
            const value = projectStream(event, ids.length);
            if (value) projected = appendLiveItem(projected, value, false);
          }
        }
      }
      assert.deepEqual(ids, ["first", "second", "third"]);
      assert.equal(projected.length, 3);
      assert.equal(server.closed, false);
    } finally {
      release?.();
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "disconnecting hung text operations releases queued input capacity for healthy rooms",
  { timeout: 8000 },
  async () => {
    const room = createRoom("agent", "hung records"),
      healthyRoom = createRoom("healthy", "healthy records");
    try {
      const fake = fakeDependencies();
      let calls = 0;
      const signals: Array<AbortSignal | undefined> = [];
      fake.deps.postToRoom = async (_id, _text, _options, signal) => {
        calls++;
        signals.push(signal);
        await new Promise<void>(() => {});
      };
      for (let index = 0; index < 40; index++) {
        const guest = await imageTestGuest(room, fake.deps, "Guest");
        for (let seq = 1; seq <= 4; seq++)
          await guest.channel.send(
            encoder.encode(
              JSON.stringify({
                v: 2,
                sessionId: guest.welcome.sessionId,
                seq,
                id: crypto.randomUUID(),
                kind: "message",
                payload: { message: "record " + seq },
              }),
            ).buffer,
          );
        await waitFor(() => calls === index + 1);
        await new Promise((resolve) => setImmediate(resolve));
        guest.channel.close();
      }
      assert.equal(
        calls,
        40,
        "queued records behind a disconnected operation must never reach SDK",
      );
      assert.ok(
        signals.every((signal) => signal?.aborted),
        "executing SDK operations must be canceled",
      );
      const healthy = await imageTestGuest(
        healthyRoom,
        fakeDependencies().deps,
      );
      const response = await healthy.request("submission_status", {
        submissionKey: "s".repeat(24),
      });
      assert.equal(response.code, "submission_missing");
      healthy.channel.close();
    } finally {
      closeSecureRoom(room.token);
      closeSecureRoom(healthyRoom.token);
      deleteRoom(room.token);
      deleteRoom(healthyRoom.token);
    }
  },
);

async function queueClientRecords(
  guest: Awaited<ReturnType<typeof imageTestGuest>>,
  kind: "message" | "answer",
  count = 4,
) {
  for (let seq = 1; seq <= count; seq++)
    await guest.channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          sessionId: guest.welcome.sessionId,
          seq,
          id: crypto.randomUUID(),
          kind,
          payload:
            kind === "message"
              ? { message: `record ${seq}` }
              : { questionId: "question", actionId: "yes" },
        }),
      ).buffer,
    );
}

test(
  "text operation deadlines cancel execution, close queued work and restore healthy input",
  { timeout: 5000 },
  async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { SECURE_ROOM_OPERATION_TIMEOUT_MS } =
      await import("../src/secure-room.js");
    const room = createRoom("agent", "deadlines"),
      other = createRoom("other", "after deadlines");
    try {
      const fake = fakeDependencies();
      let calls = 0;
      let operationSignal: AbortSignal | undefined;
      fake.deps.postToRoom = async (_id, _text, _options, signal) => {
        calls++;
        operationSignal = signal;
        await new Promise<void>(() => {});
      };
      const guest = await imageTestGuest(room, fake.deps, "Guest");
      await queueClientRecords(guest, "message");
      await waitFor(() => calls === 1);
      await new Promise((resolve) => setImmediate(resolve));
      t.mock.timers.tick(SECURE_ROOM_OPERATION_TIMEOUT_MS);
      assert.equal(guest.server.closed, true);
      assert.equal(operationSignal?.aborted, true);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(calls, 1);
      const healthy = await imageTestGuest(other, fakeDependencies().deps);
      assert.equal(
        (
          await healthy.request("submission_status", {
            submissionKey: "s".repeat(24),
          })
        ).code,
        "submission_missing",
      );
      healthy.channel.close();
    } finally {
      closeSecureRoom(room.token);
      closeSecureRoom(other.token);
      deleteRoom(room.token);
      deleteRoom(other.token);
    }
  },
);

test(
  "late canceled SDK completion cannot release another connection's full input reservation",
  { timeout: 8000 },
  async () => {
    const oldRoom = createRoom("old", "old input"),
      rooms = Array.from({ length: 33 }, (_, index) =>
        createRoom(`new-${index}`, `new ${index}`),
      );
    const guests: Array<Awaited<ReturnType<typeof imageTestGuest>>> = [];
    let resolveOld!: () => void;
    try {
      const oldFake = fakeDependencies();
      oldFake.deps.postToRoom = () =>
        new Promise<void>((resolve) => {
          resolveOld = resolve;
        });
      const old = await imageTestGuest(oldRoom, oldFake.deps);
      await queueClientRecords(old, "message");
      await waitFor(() => Boolean(resolveOld));
      old.channel.close();
      deleteRoom(oldRoom.token);
      const busy = fakeDependencies();
      let calls = 0;
      busy.deps.postToRoom = async () => {
        calls++;
        await new Promise<void>(() => {});
      };
      for (let index = 0; index < 32; index++) {
        const guest = await imageTestGuest(rooms[index], busy.deps);
        guests.push(guest);
        await queueClientRecords(guest, "message");
        await waitFor(() => calls === index + 1);
      }
      resolveOld();
      await new Promise((resolve) => setImmediate(resolve));
      const blocked = await imageTestGuest(rooms[32], busy.deps);
      guests.push(blocked);
      await queueClientRecords(blocked, "message", 1).catch(() => {});
      await waitFor(() => blocked.server.closed);
      assert.equal(
        calls,
        32,
        "late release must not undercount 128 live reservations",
      );
    } finally {
      resolveOld?.();
      for (const guest of guests) guest.channel.close();
      closeSecureRoom(oldRoom.token);
      deleteRoom(oldRoom.token);
      for (const room of rooms) {
        closeSecureRoom(room.token);
        deleteRoom(room.token);
      }
    }
  },
);

test(
  "disconnect releases the byte budget before the record-count budget is reached",
  { timeout: 8000 },
  async () => {
    const room = createRoom("agent", "byte leases"),
      other = createRoom("other", "healthy byte leases");
    const fake = fakeDependencies();
    let calls = 0;
    fake.deps.postToRoom = async () => {
      calls++;
      await new Promise<void>(() => {});
    };
    try {
      for (let index = 0; index < 40; index++) {
        const guest = await imageTestGuest(room, fake.deps);
        for (let seq = 1; seq <= 2; seq++)
          await guest.channel.send(
            encoder.encode(
              JSON.stringify({
                v: 2,
                sessionId: guest.welcome.sessionId,
                seq,
                id: crypto.randomUUID(),
                kind: "message",
                payload: { message: "x".repeat(60 * 1024) },
              }),
            ).buffer,
          );
        await waitFor(() => calls === index + 1);
        await new Promise((resolve) => setImmediate(resolve));
        guest.channel.close();
      }
      assert.equal(
        calls,
        40,
        "only the first large record from each disconnected client executes",
      );
      // Eighty records remain below the 128-record cap, while their cumulative
      // serialized payload exceeds 4 MiB. This independently exercises byte leases.
      const healthy = await imageTestGuest(other, fakeDependencies().deps);
      assert.equal(
        (
          await healthy.request("submission_status", {
            submissionKey: "s".repeat(24),
          })
        ).code,
        "submission_missing",
      );
      healthy.channel.close();
    } finally {
      closeSecureRoom(room.token);
      closeSecureRoom(other.token);
      deleteRoom(room.token);
      deleteRoom(other.token);
    }
  },
);

test(
  "disconnecting the uploader keeps a committed image dispatch room-owned until late SDK acceptance",
  { timeout: 5000 },
  async () => {
    const room = createRoom("agent", "room-owned dispatch"),
      fake = fakeDependencies();
    const { readFileSync } = await import("node:fs");
    const bytes = readFileSync(
      new URL("./fixtures/room-images/fixture.png", import.meta.url),
    );
    let complete!: () => void;
    let operationSignal: AbortSignal | undefined;
    let calls = 0;
    let subscriber: Parameters<SecureRoomDeps["subscribeAgent"]>[1] | null =
      null;
    const history: Awaited<ReturnType<SecureRoomDeps["fetchFullHistory"]>> = [];
    fake.deps.fetchFullHistory = async () => history;
    fake.deps.subscribeAgent = async (_id, handler) => {
      subscriber = handler;
      return () => {
        subscriber = null;
      };
    };
    fake.deps.postToRoom = async (_id, text, options, signal) => {
      calls++;
      operationSignal = signal;
      await new Promise<void>((resolve) => {
        complete = resolve;
      });
      const item = {
        type: "user_message" as const,
        text,
        messageId: options!.messageId,
        clientMessageId: options!.messageId,
      };
      history.push({ item, timestamp: "2026-10-27T00:00:00Z" });
      subscriber?.({
        agentId: "agent",
        timestamp: "2026-10-27T00:00:00Z",
        event: { type: "timeline", provider: "mock", item },
      });
    };
    try {
      const uploader = await imageTestGuest(room, fake.deps);
      const begin = await uploader.request("image_begin", {
        mimeType: "image/png",
        byteLength: bytes.length,
      });
      assert.equal(begin.ok, true);
      const auth = begin.value as { imageId: string; capability: string };
      await uploader.request("image_chunk", {
        ...auth,
        offset: 0,
        data: bytes.toString("base64"),
      });
      await uploader.request("image_finish", auth);
      const submissionKey = crypto.randomUUID().replaceAll("-", "");
      const payload = { ...auth, message: "pending image", submissionKey };
      void uploader.request("message", payload);
      await waitFor(() => Boolean(complete));
      assert.ok(operationSignal);
      uploader.channel.close();
      assert.equal(
        operationSignal.aborted,
        false,
        "client cancellation must not abort committed room dispatch",
      );
      const observer = await imageTestGuest(room, fake.deps, "Observer");
      assert.equal(
        (
          (await observer.request("submission_status", { submissionKey }))
            .value as { status: string }
        ).status,
        "pending",
      );
      complete();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(
        (
          (await observer.request("submission_status", { submissionKey }))
            .value as { status: string }
        ).status,
        "accepted",
      );
      assert.equal(operationSignal.aborted, false);
      assert.equal((await observer.request("message", payload)).ok, true);
      assert.equal(calls, 1);
      observer.channel.close();
      const rejoined = await imageTestGuest(room, fake.deps, "Rejoined");
      const entries = rejoined.welcome.payload.history as Array<{
        item: { roomImages: Array<{ id: string }> };
      }>;
      assert.equal(entries[0].item.roomImages[0].id, auth.imageId);
      const downloaded = await rejoined.request("image_read", {
        imageId: auth.imageId,
        offset: 0,
      });
      assert.deepEqual(
        Buffer.from((downloaded.value as { data: string }).data, "base64"),
        bytes,
      );
      rejoined.channel.close();
    } finally {
      complete?.();
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

async function connectAgent(
  room: ReturnType<typeof createRoom>,
  deps: SecureRoomDeps,
  displayName: string,
  activity = false,
  ownerKey?: string,
  rateLimit: (token: string) => boolean = () => true,
) {
  const [server, peer] = socketPair(),
    records = receivedRecords();
  const opened = openSecureRoomSocket(
    `/v2/rooms/${room.token}/ws`,
    server,
    rateLimit,
    async () => {
      throw new Error("unreachable");
    },
    deps,
  );
  const channel = await createClientChannel(
    browserTransport(peer),
    room.hostPublicKey,
    {
      onmessage: records.onmessage,
      onerror() {},
    },
  );
  assert.equal(await opened, true);
  await channel.send(
    encoder.encode(
      JSON.stringify({
        v: 2,
        kind: "join_agent",
        joinAttemptId: crypto.randomUUID(),
        inviteSecret: ownerKey ?? room.inviteSecret,
        ...(ownerKey && { ownerKey }),
        displayName,
        ownerName: "Alice",
        capabilities: {
          "room-images-v1": true,
          roomAgents: true,
          ...(activity && { agentActivity: true }),
        },
      }),
    ).buffer,
  );
  const welcome = await records.next();
  assert.equal(welcome.kind, "agent_welcome");
  assert.deepEqual(Object.keys(welcome.payload).sort(), [
    ...(activity ? ["agentActivity"] : []),
    "agentId",
    "pairingCode",
    "roomLabel",
    "status",
  ]);
  assert.equal(welcome.payload.status, "pending");
  const agentId = String(welcome.payload.agentId);
  let seq = 0;
  async function send(kind: string, payload: unknown) {
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind,
          id: crypto.randomUUID(),
          seq: ++seq,
          sessionId: welcome.sessionId,
          payload,
        }),
      ).buffer,
    );
  }
  return { agentId, channel, peer, records, send };
}

test(
  "agent admission is separate from browser membership, history, tools and approvals",
  { timeout: 5000 },
  async () => {
    const room = createRoom("private", "Example");
    const fake = fakeDependencies();
    const admin = roomAgents(room);
    const incapableDeps = {
      ...fake.deps,
      fetchFullHistory: async () => {
        throw new Error("private history queried");
      },
      subscribeAgent: async () => {
        throw new Error("private session observed");
      },
    };
    try {
      const connector = await connectAgent(room, incapableDeps, "Billing");
      const [{ id, pairingCode }] = admin.registrations();
      assert.match(pairingCode, /^\d{6}$/);
      assert.deepEqual(admin.snapshot(), { agents: [], exchanges: [] });
      assert.throws(() => admin.ask(id, "Hello?", "Host"), /agent_unavailable/);
      const guest = await imageTestGuest(
        room,
        fake.deps,
        "Sam",
        undefined,
        true,
      );
      assert.deepEqual(guest.welcome.payload.collaboration, {
        agents: [],
        exchanges: [],
      });
      fake.publish({ type: "turn_started", provider: "never-forward-this" });
      assert.ok(admin.approve(id));
      // No browser presence, private event, history or alternate RPC was delivered.
      assert.equal((await connector.records.next()).kind, "agent_approved");
      const receipt = await guest.request("ask_agent", {
        agentId: id,
        text: "When do credits expire?",
      });
      assert.equal(receipt.ok, true);
      const question = await connector.records.next();
      assert.equal(question.kind, "agent_question");
      assert.equal(question.payload.askedBy, "Sam");
      assert.deepEqual(receipt.value, { id: question.payload.id });
      fake.publish({ type: "replacement", epoch: "new-timeline" });
      assert.ok(guest.browser.closed);
      assert.equal(connector.peer.closed, false);
      await connector.send("agent_reply", {
        id: question.payload.id,
        text: "After a year.",
      });
      assert.equal((await connector.records.next()).payload.ok, true);
      const rejoined = await imageTestGuest(
        room,
        fake.deps,
        "Sam",
        undefined,
        true,
      );
      assert.deepEqual(
        rejoined.welcome.payload.collaboration,
        admin.snapshot(),
      );
      assert.equal(admin.snapshot().exchanges[0].answer, "After a year.");
      // Even an approved connector cannot address the host agent or use ordinary guest RPCs.
      await connector.send("message", { message: "change private state" });
      await waitFor(() => connector.peer.closed);
      assert.deepEqual(fake.sentMessages, []);
      assert.deepEqual(admin.registrations(), []);
    } finally {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "discussion releases three addressed answers at most and cancellation rejects late or cross-agent replies",
  { timeout: 5000 },
  async () => {
    const room = createRoom("private", "Review");
    const fake = fakeDependencies(),
      admin = roomAgents(room);
    try {
      const first = await connectAgent(room, fake.deps, "Billing");
      const second = await connectAgent(room, fake.deps, "Product");
      for (const agent of [first, second]) {
        admin.approve(agent.agentId);
        assert.equal((await agent.records.next()).kind, "agent_approved");
      }
      const guest = await imageTestGuest(
        room,
        fake.deps,
        "Vic",
        undefined,
        true,
      );
      assert.equal(
        (
          await guest.request("ask_agent", {
            agentId: first.agentId,
            partnerId: second.agentId,
            text: "Should credits roll over?",
          })
        ).ok,
        true,
      );
      const initial = await first.records.next();
      assert.equal(initial.kind, "agent_question");
      await second.send("agent_reply", {
        id: initial.payload.id,
        text: "forged",
      });
      assert.equal((await second.records.next()).payload.ok, false);
      assert.throws(
        () => admin.ask(second.agentId, "parallel?", "Host"),
        /agent_busy/,
      );
      await first.send("agent_reply", {
        id: initial.payload.id,
        text: "Yes, until renewal.",
      });
      assert.equal((await first.records.next()).payload.ok, true);
      const followup = await second.records.next();
      assert.match(String(followup.payload.text), /Yes, until renewal/);
      await second.send("agent_reply", {
        id: followup.payload.id,
        text: "Which date counts as renewal?",
      });
      assert.equal((await second.records.next()).payload.ok, true);
      const last = await first.records.next();
      assert.equal(last.payload.text, "Which date counts as renewal?");
      await first.send("agent_reply", {
        id: last.payload.id,
        text: "The invoice date.",
      });
      assert.equal((await first.records.next()).payload.ok, true);
      assert.deepEqual(
        admin.snapshot().exchanges.map((e) => [e.discussionId, e.status]),
        Array(3).fill([initial.payload.id, "answered"]),
      );

      const id = admin.ask(
        first.agentId,
        "Another question?",
        "Host",
        second.agentId,
      );
      assert.equal((await first.records.next()).payload.id, id);
      assert.equal(
        (await guest.request("stop_discussion", { discussionId: id })).ok,
        true,
      );
      assert.equal((await first.records.next()).kind, "agent_cancel");
      await first.send("agent_reply", { id, text: "too late" });
      assert.equal((await first.records.next()).payload.ok, false);
      const detached = admin.ask(
        first.agentId,
        "One more?",
        "Host",
        second.agentId,
      );
      assert.equal((await first.records.next()).payload.id, detached);
      admin.remove(second.agentId);
      assert.equal((await first.records.next()).kind, "agent_cancel");
      assert.equal(admin.snapshot().exchanges.at(-1)?.status, "closed");
      assert.deepEqual(fake.sentMessages, []);
    } finally {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    }
  },
);

test(
  "an explicit live host question reaches one admitted agent across all shared links, without a browser or private-session injection",
  { timeout: 5000 },
  async () => {
    const room = createRoom("shared-host", "Billing review");
    const other = createRoom("shared-host", "Support review");
    const fake = fakeDependencies();
    const billing = roomAgents(room),
      support = roomAgents(other);
    const provider = "mock";
    const start = (turnId: string) =>
      fake.publish({ type: "turn_started", provider, turnId });
    const piece = (turnId: string, text: string, messageId = "answer") =>
      fake.publish({
        type: "timeline",
        provider,
        turnId,
        item: { type: "assistant_message", text, messageId },
      });
    const finish = (turnId: string) =>
      fake.publish({ type: "turn_completed", provider, turnId });
    const ask = (turnId: string, text: string) => {
      start(turnId);
      piece(turnId, text);
      finish(turnId);
    };
    try {
      const target = await connectAgent(room, fake.deps, "Credit policy");
      ask("before-approval", "@Credit policy, Am I eligible?");
      billing.approve(target.agentId);
      await target.records.next();
      const bystander = await connectAgent(other, fake.deps, "Ledger");
      support.approve(bystander.agentId);
      await bystander.records.next();
      fake.deps.fetchFullHistory = async () => [
        {
          item: {
            type: "assistant_message",
            text: "@Credit policy, replay this old question?",
          },
          timestamp: "2026-01-01T00:00:00Z",
        },
      ];
      const web = await imageTestGuest(room, fake.deps, "Pat", undefined, true);
      assert.deepEqual(billing.snapshot().exchanges, []);
      web.channel.close();

      // A canceled, truncated, quoted or overlong sentence cannot transfer content.
      piece("mid-turn", "@Credit policy, Did I miss the start?");
      finish("mid-turn");
      ask("quote", "The customer wrote: @Credit policy, what is the price?");
      ask("multi", "@Credit policy, @Ledger, what is the price?");
      ask("large", "@Credit policy, " + "x".repeat(1100) + "?");
      start("cancel");
      piece("cancel", "@Credit policy, Cancel me?");
      fake.publish({
        type: "turn_canceled",
        provider,
        turnId: "cancel",
        reason: "stop",
      });
      finish("cancel");
      start("tool");
      fake.publish({
        type: "timeline",
        provider,
        item: { type: "user_message", text: "@Credit policy, user text?" },
      });
      finish("tool");
      start("gap");
      piece("gap", "@Credit policy, Missed a piece?");
      fake.publish({ type: "subscription_restored" });
      finish("gap");

      const namesake = await connectAgent(other, fake.deps, "CREDIT POLICY");
      support.approve(namesake.agentId);
      await namesake.records.next();
      ask("ambiguous", "@Credit policy, Who would receive this?");
      support.remove(namesake.agentId);
      ask("ambiguous", "@Credit policy, Who would receive this?");
      const samePerson = await imageTestGuest(
        other,
        fake.deps,
        "Credit policy",
      );
      ask("person", "@Credit policy, Is that a person or an agent?");
      samePerson.channel.close();
      assert.deepEqual(billing.snapshot().exchanges, []);
      assert.deepEqual(support.snapshot().exchanges, []);

      start("credits");
      piece("credits", "Work in progress.", "commentary");
      piece("credits", "@Credit po");
      piece("credits", "licy, When do credits expire?");
      assert.equal(billing.snapshot().exchanges.length, 0);
      finish("credits");
      const received = await target.records.next();
      assert.equal(received.kind, "agent_question");
      assert.deepEqual(received.payload, {
        id: billing.snapshot().exchanges[0].id,
        askedBy: "Host agent",
        text: "When do credits expire?",
      });
      const posted = billing.snapshot().exchanges[0];
      assert.equal(posted.sourceMessageId, "answer");
      assert.ok(
        posted.timestamp && Number.isFinite(Date.parse(posted.timestamp)),
      );
      start("busy");
      piece("busy", "@Credit policy, A simultaneous question?");
      finish("busy");
      assert.equal(billing.snapshot().exchanges.length, 1);
      await target.send("agent_reply", {
        id: received.payload.id,
        text: "@Ledger, Should we loop?",
      });
      assert.equal((await target.records.next()).payload.ok, true);
      assert.equal(
        billing.snapshot().exchanges[0].answer,
        "@Ledger, Should we loop?",
      );
      assert.equal(billing.snapshot().exchanges[0].timestamp, posted.timestamp);
      assert.equal(roomAttentionFor("shared-host")[0]?.kind, "result");
      assert.deepEqual(support.snapshot().exchanges, []);
      assert.deepEqual(fake.sentMessages, []);
      ask("credits", "@Credit policy, When do credits expire?");
      assert.equal(billing.snapshot().exchanges.length, 1);
      ask("later", "@Credit policy: Can a plan roll over?");
      const later = await target.records.next();
      await target.send("agent_decline", { id: later.payload.id });
      await target.records.next();
      const results = roomAttentionFor("shared-host");
      assert.equal(results.length, 1);
      assert.equal(results[0].kind, "result");
      assert.match("text" in results[0] ? results[0].text : "", /closed/);
      const addressed = support.ask(bystander.agentId, "Who signs off?", "Pat");
      await bystander.records.next();
      await bystander.send("agent_reply", {
        id: addressed,
        text: "@Host, can you confirm?",
      });
      await bystander.records.next();
      const mention = roomAttentionFor("shared-host").find(
        (item) => item.kind === "mention",
      );
      assert.ok(mention && mention.kind === "mention");
      assert.equal(mention.text, "@Host, can you confirm?");
      const rejoined = await imageTestGuest(
        room,
        fake.deps,
        "Pat",
        undefined,
        true,
      );
      assert.deepEqual(
        rejoined.welcome.payload.collaboration,
        billing.snapshot(),
      );
    } finally {
      closeSecureRoom(room.token);
      closeSecureRoom(other.token);
      deleteRoom(room.token);
      deleteRoom(other.token);
    }
  },
);

test("legacy consultations use the same isolated host and forward the actual question", async () => {
  const question =
    "How much disk space does each local HER test environment occupy?";
  const facts = "Two sessions are active. Older sessions need human review.";
  const consult = consultHost(async (input) => {
    assert.equal(input.text, question);
    assert.equal(input.fromAgent, true);
    return facts;
  });
  assert.equal(
    await consult(
      "what is going on with her local env taking so much disk space",
      new AbortController().signal,
      question,
    ),
    facts,
  );
});

test(
  "one explicit guest request consults the isolated host once, then only its approved responder",
  { timeout: 8000 },
  async (t) => {
    const room = createRoom("storage-agent", "Consultation");
    const fake = fakeDependencies();
    fake.deps.agentInfo = async () => ({
      status: "idle",
      title: "Storage",
      provider: "mock",
    });
    const admin = roomAgents(room);
    t.after(() => {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    });
    const peer = await connectAgent(room, fake.deps, "Storage", true);
    admin.approve(peer.agentId);
    assert.equal((await peer.records.next()).kind, "agent_approved");
    const guest = await imageTestGuest(
      room,
      fake.deps,
      "Sam",
      undefined,
      true,
      { routing: true },
    );
    assert.equal(
      (guest.welcome.payload.collaboration as { hostConsultation: boolean })
        .hostConsultation,
      true,
    );
    const question =
      "The host agent created multiple local environments to test automations. Chat with it to find out what can be safely deleted and how to limit disk space in future tests.";
    const send = (
      submissionKey = crypto.randomUUID(),
      hostConsultation = true,
      text = question,
    ) =>
      guest.request("room_message", {
        mode: "direct",
        message: "@Storage " + text,
        agentIds: [peer.agentId],
        participantIds: [],
        submissionKey,
        hostConsultation,
      });
    const key = crypto.randomUUID();
    const receipt = await send(key);
    assert.equal(receipt.ok, true);
    assert.deepEqual((await send(key)).value, receipt.value);
    assert.equal(fake.sentMessages.length, 1);
    assert.equal(
      JSON.parse(fake.sentMessages[0].split("\n").at(-1)!).text,
      question,
    );
    const state = () => admin.snapshot(true).exchanges.at(-1)!;
    assert.equal(state().activity, "consulting");
    assert.equal(
      admin.reply(peer.agentId, state().id, "Premature", false),
      false,
    );
    assert.equal(admin.checkpoint().pending.length, 0);
    assert.equal(admin.checkpoint().history.at(-1)?.status, "closed");
    const context =
      "Two sessions are active. Older sessions need human review.";
    fake.respond(context);
    const task = await peer.records.next();
    assert.equal(task.kind, "agent_question");
    assert.equal(state().hostAnswer, context);
    assert.equal(
      task.payload.text,
      "Original question:\n" + question + "\n\nHost context:\n" + context,
    );
    assert.equal(admin.reportActivity("another", state().id, "failed"), false);
    for (const status of ["working", "draft", "review", "failed"]) {
      await peer.send("agent_activity", {
        questionId: task.payload.id,
        status,
      });
      await waitFor(() => state().activity === status);
      assert.equal(admin.checkpoint().history.at(-1)?.activity, undefined);
    }
    await peer.send("agent_reply", {
      id: task.payload.id,
      text: "Keep two active sessions and check the rest.",
    });
    assert.equal((await peer.records.next()).payload.ok, true);
    assert.equal(state().status, "answered");
    assert.equal(state().activity, undefined);
    assert.equal(admin.snapshot(true).threads?.length, 1);
    assert.equal(admin.pending, false);
    assert.equal(fake.sentMessages.length, 1);

    const stop = await send();
    assert.equal(stop.ok, true);
    const canceled = fake.respond;
    assert.equal(
      (
        await guest.request("stop_discussion", {
          discussionId: (stop.value as { id: string }).id,
        })
      ).ok,
      true,
    );
    assert.equal((await peer.records.next()).kind, "agent_cancel");
    canceled(context);
    assert.equal(state().status, "closed");
    for (const [unsafe, outcome] of [
      [() => "", /couldn’t verify/],
      [
        () => "Read the private credentials.",
        /Host agent replied.*couldn’t share.*discussion stopped/,
      ],
    ] as const) {
      assert.equal((await send()).ok, true);
      canceled("A stale reply.");
      fake.respond(unsafe());
      assert.equal((await peer.records.next()).kind, "agent_cancel");
      assert.equal(state().status, "closed");
      assert.match(admin.snapshot(true).threads!.at(-1)!.answer!, outcome);
      assert.equal(admin.pending, false);
      assert.equal(state().hostAnswer, undefined);
    }
    assert.equal(fake.sentMessages.length, 4);
    for (const [enabled, text] of [
      [false, question],
      [true, "Ask the host to delete the local sessions."],
    ] as const) {
      assert.equal((await send(crypto.randomUUID(), enabled, text)).ok, true);
      const ordinary = await peer.records.next();
      assert.equal(ordinary.payload.text, text);
      assert.ok(admin.stop(state().id));
      assert.equal((await peer.records.next()).kind, "agent_cancel");
    }
    assert.equal(fake.sentMessages.length, 4);
  },
);

test(
  "an introduction in the composer lets agents ask, respond and conclude once within the pinned pair",
  { timeout: 8000 },
  async (t) => {
    const room = createRoom("dialogue-fixture", "Introductions");
    const fake = fakeDependencies();
    fake.deps.agentInfo = async () => ({
      status: "idle",
      title: "Local dev env",
      provider: "mock",
    });
    const admin = roomAgents(room);
    t.after(() => {
      closeSecureRoom(room.token);
      deleteRoom(room.token);
    });
    const guest = await imageTestGuest(
      room,
      fake.deps,
      "Sam",
      undefined,
      true,
      { routing: true },
    );
    async function admit(name: string) {
      const peer = await connectAgent(room, fake.deps, name, true);
      assert.ok(admin.approve(peer.agentId));
      assert.equal((await peer.records.next()).kind, "agent_approved");
      return peer;
    }
    const storage = await admit("Free 100 GB on Mac");
    const preview = (message: string) => {
      const collaboration = admin.snapshot(true);
      const p = routePreview(
        message,
        { collaboration, recipients: roomRecipients([], collaboration) },
        [],
        false,
        false,
      );
      assert.equal(p.blocked, false, p.hint);
      assert.equal(p.route.dialogue, true, p.hint);
      return { ...p.route, message, submissionKey: crypto.randomUUID() };
    };
    type Peer = typeof storage;
    const turn = async (peer: Peer, expected: string, answer: string) => {
      const task = await peer.records.next();
      assert.equal(task.kind, "agent_question");
      const dialogue = parseDialogue(String(task.payload.text));
      assert.equal(dialogue?.stage, expected, String(task.payload.text));
      await peer.send("agent_reply", { id: task.payload.id, text: answer });
      assert.equal((await peer.records.next()).payload.ok, true);
      return dialogue!;
    };
    const generic = preview(
      "@Free 100 GB on Mac Hey, this other agent is here. Ask your questions and just chat with one another.",
    );
    const opener = preview(
      "@Free 100 GB on Mac you can ask your questions about what is going on with her local env taking so much disk space",
    );
    assert.equal(opener.dialoguePartner, "host-agent");
    assert.deepEqual(opener.agentIds, [storage.agentId, "host-agent"]);
    admin.setPaused(true);
    assert.equal(
      (await guest.request("room_message", opener)).code,
      "agent_paused",
    );
    admin.setPaused(false);
    assert.equal(
      (
        await guest.request("room_message", {
          ...opener,
          dialoguePartner: storage.agentId,
        })
      ).ok,
      false,
    );
    const begin = await guest.request("room_message", opener);
    assert.equal(begin.ok, true);
    assert.equal(fake.sentMessages.length, 0);
    const question = "Which local testing sessions are active?";
    const reply =
      "Local HER test sessions use 30.5 GB. Two have active references and 46 have no confirmed current use. Reusable caches and automatic cleanup of disposable test environments reduce future disk usage.";
    const summary =
      "HER sessions use 30.5 GB. Keep the two active sessions. The other 46 need review before cleanup.";
    const topic =
      "what is going on with her local env taking so much disk space";
    assert.equal((await turn(storage, "ask", question)).topic, topic);
    await waitFor(() => fake.sentMessages.length === 1);
    assert.equal(
      JSON.parse(fake.sentMessages[0].split("\n").at(-1)!).text,
      question,
    );
    fake.respond(reply);
    const received = await turn(storage, "summarize", summary);
    assert.equal(received.topic, topic);
    assert.equal(received.question, question);
    assert.equal(received.reply, reply);
    assert.equal(admin.snapshot(true).exchanges.at(-1)?.hostAnswer, reply);
    assert.equal(admin.pending, false);
    assert.equal(admin.snapshot(true).threads?.at(-1)?.answer, summary);
    assert.equal(admin.snapshot(true).threads?.at(-1)?.message, opener.message);
    assert.deepEqual(
      (await guest.request("room_message", opener)).value,
      begin.value,
    );
    const planner = await admit("Planning");
    assert.equal(
      (
        await guest.request("room_message", {
          ...generic,
          submissionKey: crypto.randomUUID(),
        })
      ).ok,
      false,
    );
    const pair = preview(
      "@Free 100 GB on Mac and @Planning, chat with each other about disk usage.",
    );
    assert.equal(pair.dialoguePartner, planner.agentId);
    assert.equal(
      (
        await guest.request("room_message", {
          ...pair,
          dialoguePartner: "host-agent",
        })
      ).ok,
      false,
    );
    assert.equal((await guest.request("room_message", pair)).ok, true);
    assert.ok(admin.isBusy(planner.agentId));
    assert.equal((await turn(storage, "ask", question)).topic, "disk usage");
    assert.equal((await turn(planner, "respond", reply)).question, question);
    assert.equal(
      (await turn(storage, "summarize", "Keep the active sessions.")).reply,
      reply,
    );
    assert.equal(admin.pending, false);
    assert.equal(fake.sentMessages.length, 1);
    assert.equal(
      admin.snapshot(true).threads?.at(-1)?.answer,
      "Keep the active sessions.",
    );
    const again = () =>
      guest.request("room_message", {
        ...pair,
        submissionKey: crypto.randomUUID(),
      });
    assert.equal((await again()).ok, true);
    await turn(storage, "ask", "Please delete the other sessions.");
    assert.equal(admin.pending, false);
    assert.equal((await again()).ok, true);
    await turn(storage, "ask", question);
    const pending = await planner.records.next();
    assert.equal(pending.kind, "agent_question");
    assert.ok(admin.stop(admin.snapshot(true).threads!.at(-1)!.id));
    assert.equal((await planner.records.next()).kind, "agent_cancel");
    assert.equal(
      admin.reply(planner.agentId, String(pending.payload.id), reply, false),
      false,
    );
    assert.equal(admin.pending, false);
    assert.equal(fake.sentMessages.length, 1);

    // An ordinary conversational request still pins the host when a third
    // responder is present. A recommendation must not suppress the facts.
    const natural = preview(
      "hey @Free 100 GB on Mac you can chat with the host agent to find out why the local env set up takes too much disk space",
    );
    assert.equal(natural.dialoguePartner, "host-agent");
    assert.equal((await guest.request("room_message", natural)).ok, true);
    const first = await turn(storage, "ask", question);
    assert.match(first.topic, /^why the local env/);
    await waitFor(() => fake.sentMessages.length === 2);
    const facts =
      "Two test environments were last seen active. Current use and backups are unverified.";
    fake.respond(facts + " Reuse caches and clean up disposable runs.");
    const final =
      "Two test environments were recently active. Their current use remains unverified.";
    assert.equal((await turn(storage, "summarize", final)).reply, facts);
    const snapshot = admin.snapshot(true);
    assert.equal(snapshot.exchanges.at(-1)?.hostAnswer, facts);
    assert.equal(snapshot.threads?.at(-1)?.answer, final);
    assert.equal(admin.pending, false);
  },
);

test(
  "encrypted conversation delivers the human post and every guest reply to the host exactly once, without exposing native control traffic",
  { timeout: 8000 },
  async (t) => {
    const room = createRoom("conversation", "Planning");
    t.after(async () => {
      await closeSecureRoom(room.token);
      deleteRoom(room.token);
    });
    const fake = fakeDependencies();
    const history: Awaited<ReturnType<SecureRoomDeps["fetchFullHistory"]>> = [
      {
        item: { type: "assistant_message", text: "Earlier native chat" },
        timestamp: new Date().toISOString(),
      },
    ];
    const hostReplies = [
      "Sí, revisemos los resultados.",
      "Los dos primeros están listos.\nEl tercero sigue abierto.",
      "Gracias por confirmarlo.\n" +
        "Seguimos con el análisis. ".repeat(170) +
        "Fin.",
    ];
    let pendingSignal: AbortSignal | undefined;
    fake.deps.agentInfo = async () => ({
      status: "idle",
      title: "Planning",
      provider: "mock",
    });
    fake.deps.fetchFullHistory = async () => history;
    fake.deps.reply = async (_, prompt, signal) => {
      const index = fake.sentMessages.push(prompt) - 1;
      if (index >= hostReplies.length) {
        pendingSignal = signal;
        return new Promise<string>((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          }),
        );
      }
      return hostReplies[index];
    };
    const join = (name: string, secret?: string) =>
      imageTestGuest(room, fake.deps, name, undefined, true, {
        secret,
        routing: true,
        conversation: true,
      });
    const alice = await join("Alice");
    const initial = alice.welcome.payload.collaboration;
    assert.ok(isRoomAgentCollaboration(initial) && initial.conversation);
    assert.ok(initial.agentKey);
    const peer = await connectAgent(
      room,
      fake.deps,
      "QA",
      false,
      initial.agentKey,
    );
    assert.ok(roomAgents(room).approve(peer.agentId));
    assert.equal((await peer.records.next()).kind, "agent_approved");
    const observer = await join("Leo");
    const post = (body: Record<string, unknown>) =>
      alice.request("room_message", {
        conversation: true,
        mode: "auto",
        agentIds: [],
        participantIds: [],
        submissionKey: crypto.randomUUID(),
        ...body,
      });
    assert.ok((await post({ mode: "people", message: "People-only note" })).ok);
    assert.equal(fake.sentMessages.length, 0);
    const message = "Gracias 👍\n話しましょう。";
    const submission = { message, submissionKey: crypto.randomUUID() };
    const receipt = await post(submission);
    assert.ok(receipt.ok);
    assert.deepEqual((await post(submission)).value, receipt.value);
    const first = await peer.records.next();
    assert.equal(first.kind, "agent_question");
    assert.equal(first.payload.text, message);
    assert.equal(first.payload.askedBy, "Alice");
    assert.deepEqual(first.payload.peers, ["Host agent"]);
    const control =
      /\[Room conversation\]|\[Room [0-9a-f]{12}\]|Unpublished native/;
    const excluded = /People-only note|Earlier native chat|Unpublished native/;
    const guestReplies = [
      "@Host agent, Revisa los tres.\nIndica el estado.",
      "Entendido.",
    ];
    const release = async (id: unknown, text: string) => {
      await peer.send("agent_reply", { id, text });
      const response = await peer.records.next();
      assert.equal(response.kind, "response");
      assert.equal(response.payload.ok, true);
    };
    await release(first.payload.id, guestReplies[0]);
    const followup = await peer.records.next();
    assert.equal(followup.kind, "agent_question");
    assert.equal(followup.payload.askedBy, "Host agent");
    assert.equal(followup.payload.text, hostReplies[1]);
    for (const delivery of [first, followup]) {
      assert.doesNotMatch(JSON.stringify(delivery), control);
      assert.doesNotMatch(JSON.stringify(delivery), excluded);
    }
    await release(followup.payload.id, guestReplies[1]);

    // Read every decrypted frame of a separate browser, including the ones
    // consumed while the sender was waiting for a submission receipt.
    const { id } = receipt.value as { id: string };
    while (true) {
      const frame = await observer.received.next();
      assert.doesNotMatch(JSON.stringify(frame), control);
      if (frame.kind !== "collaboration") continue;
      const state = frame.payload;
      assert.ok(isRoomAgentCollaboration(state));
      const thread = state.threads?.find((row) => row.id === id);
      if (thread?.status !== "answered") continue;
      assert.equal(thread.conversation, true);
      assert.equal(thread.message, message);
      assert.deepEqual(
        state.exchanges
          .filter((e) => e.agentName === "Host agent")
          .map((e) => e.answer),
        hostReplies,
      );
      assert.deepEqual(
        state.exchanges
          .filter((e) => e.agentId === peer.agentId)
          .map((e) => e.answer),
        guestReplies,
      );
      break;
    }
    const inputs = fake.sentMessages.map((prompt) =>
      JSON.parse(prompt.split("\n").at(-1)!),
    );
    assert.deepEqual(
      inputs.map(({ speaker, text, fromAgent }) => [speaker, text, fromAgent]),
      [
        ["Alice", message, false],
        ["QA", guestReplies[0], true],
        ["QA", guestReplies[1], true],
      ],
    );
    assert.doesNotMatch(JSON.stringify(inputs), excluded);
    assert.equal(roomAgents(room).pending, false);
    const { secret } = observer.welcome.payload.participant as {
      secret: string;
    };
    observer.channel.close();
    const rejoined = await join("Leo", secret);
    assert.doesNotMatch(JSON.stringify(rejoined.welcome.payload), control);
    const native = JSON.stringify(rejoined.welcome.payload.history);
    assert.match(native, /Earlier native chat/);
    assert.doesNotMatch(native, /resultados|confirmarlo/);
    assert.ok(isRoomAgentCollaboration(rejoined.welcome.payload.collaboration));

    // An older browser can still read the thread without receiving the
    // reserved host ID. A message flag alone cannot opt it into this route.
    const legacy = await imageTestGuest(
      room,
      fake.deps,
      "Alex",
      undefined,
      true,
      { routing: true },
    );
    const compatible = legacy.welcome.payload.collaboration;
    assert.ok(isRoomAgentCollaboration(compatible));
    assert.equal(compatible.conversation, undefined);
    assert.ok(compatible.exchanges.every((e) => e.agentId !== "host-agent"));
    assert.equal(
      compatible.threads?.find((t) => t.id === id)?.speaker,
      "Host agent",
    );
    assert.equal(
      (
        await legacy.request("room_message", {
          mode: "auto",
          conversation: true,
          agentIds: [],
          participantIds: [],
          message,
          submissionKey: crypto.randomUUID(),
        })
      ).ok,
      false,
    );
    assert.equal(fake.sentMessages.length, 3);

    // Explicit tags are enough, without an invitation phrase, English
    // grammar, or a question mark. Stop both recipients while still active.
    const freeform =
      "@Host agent @QA\n" + "Comparad las versiones. ".repeat(20).trimEnd();
    const active = await post({
      message: freeform,
      mode: "direct",
      agentIds: ["host-agent", peer.agentId],
    });
    assert.ok(active.ok);
    const next = await peer.records.next();
    assert.equal(next.kind, "agent_question");
    assert.equal(next.payload.text, freeform);
    assert.equal(
      JSON.parse(fake.sentMessages.at(-1)!.split("\n").at(-1)!).text,
      freeform,
    );
    assert.ok(
      (
        await alice.request("stop_discussion", {
          discussionId: (active.value as { id: string }).id,
        })
      ).ok,
    );
    assert.ok(pendingSignal?.aborted);
    assert.equal((await peer.records.next()).kind, "agent_cancel");
    await peer.send("agent_reply", { id: next.payload.id, text: "Late reply" });
    assert.equal((await peer.records.next()).payload.code, "turn_closed");
    assert.equal(fake.sentMessages.length, 4);
    assert.equal(roomAgents(room).pending, false);
  },
);

test(
  "a native request returns one guest reply to its own host and never calls into another room",
  { timeout: 5000 },
  async (t) => {
    const room = createRoom("native-conversation", "Current");
    const legacy = createRoom(room.agentId, "Legacy");
    t.after(async () => {
      for (const target of [room, legacy]) {
        await closeSecureRoom(target.token);
        deleteRoom(target.token);
      }
    });
    const fake = fakeDependencies();
    const speak = (
      turnId: string,
      text: string,
      prompt?: string,
      messageId?: string,
    ) => {
      const turn = { provider: "mock", turnId };
      fake.publish({ ...turn, type: "turn_started" });
      if (prompt)
        fake.publish({
          ...turn,
          type: "timeline",
          item: {
            type: "user_message",
            text: prompt,
            clientMessageId: messageId,
          },
        });
      fake.publish({
        ...turn,
        type: "timeline",
        item: { type: "assistant_message", text, messageId: turnId },
      });
      fake.publish({ ...turn, type: "turn_completed" });
    };
    fake.deps.agentInfo = async () => ({
      status: "idle",
      title: null,
      provider: "mock",
    });
    // This name exists only across a different room link on the same host.
    // Re-interpreting the private response as a native turn would contact it.
    const hostAnswer = "@Archive, Revisa los resultados.";
    fake.deps.reply = async (_, prompt) => {
      fake.sentMessages.push(prompt);
      return hostAnswer;
    };
    const archive = await connectAgent(legacy, fake.deps, "Archive");
    assert.ok(roomAgents(legacy).approve(archive.agentId));
    await archive.records.next();
    await imageTestGuest(legacy, fake.deps, "Leo", undefined, true, {
      routing: true,
    });
    const charges: string[] = [];
    const qa = await connectAgent(
      room,
      fake.deps,
      "QA",
      false,
      undefined,
      (token) => charges.push(token) === 1,
    );
    assert.ok(roomAgents(room).approve(qa.agentId));
    await qa.records.next();
    const browser = await imageTestGuest(
      room,
      fake.deps,
      "Alice",
      undefined,
      true,
      { routing: true, conversation: true },
    );
    const question = "Resume lo de ayer.\nSin acciones.";
    speak("initial", "@QA, " + question);
    assert.deepEqual(charges, [room.token]);
    assert.ok(roomAgents(room).snapshot(true).threads?.[0]?.hostInitiated);
    const task = await qa.records.next();
    assert.equal(task.kind, "agent_question");
    assert.equal(task.payload.askedBy, "Host agent");
    assert.equal(task.payload.text, question);
    assert.equal(fake.sentMessages.length, 0);
    const text = "Deux contrôles validés.\nIl en reste un.";
    await qa.send("agent_reply", { id: task.payload.id, text });
    assert.equal((await qa.records.next()).payload.ok, true);
    while (true) {
      const event = await browser.received.next();
      if (event.kind !== "collaboration") continue;
      const state = event.payload;
      assert.ok(isRoomAgentCollaboration(state));
      const thread = state.threads?.[0];
      if (thread?.status !== "answered") continue;
      assert.ok(thread.hostInitiated && thread.conversation);
      assert.deepEqual(
        state.exchanges.map((x) => [x.agentName, x.answer]),
        [
          ["QA", text],
          ["Host agent", hostAnswer],
        ],
      );
      break;
    }
    assert.equal(fake.sentMessages.length, 1);
    const returned = JSON.parse(fake.sentMessages[0].split("\n").at(-1)!);
    assert.deepEqual(
      [returned.speaker, returned.text, returned.fromAgent],
      ["QA", text, true],
    );
    assert.deepEqual(charges, [room.token]);
    assert.equal(roomAgents(room).pending, false);
    assert.equal(roomAgents(legacy).snapshot().exchanges.length, 0);

    // Replayed and denied requests leave the observer available for other
    // rooms. A legacy-only room keeps its original one-way answer policy.
    speak("initial", "@QA, " + question);
    speak("limited", "@QA, Informe adicional.");
    assert.deepEqual(charges, [room.token, room.token]);
    assert.equal(roomAgents(room).snapshot(true).threads?.length, 1);
    speak("legacy", "@Archive, What is the status?");
    const old = await archive.records.next();
    assert.equal(old.payload.text, "What is the status?");
    await archive.send("agent_reply", { id: old.payload.id, text: "All set." });
    assert.equal((await archive.records.next()).payload.ok, true);
    assert.equal(roomAgents(legacy).pending, false);
    assert.equal(fake.sentMessages.length, 1);
  },
);
