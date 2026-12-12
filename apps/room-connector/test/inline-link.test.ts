import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { test, type TestContext } from "node:test";
import {
  ownerLink,
  type OwnerSend,
} from "../../relay-web/shared/owner-link.js";
import {
  launchKey,
  ticket,
} from "../../relay-web/src/relay/connector-handoff.js";
import { createRelay } from "../../relay-web/src/relay/relay.js";

type LinkEvent = "ready" | "message" | "offline";

async function pair(t: TestContext) {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    limits: { maxRoutes: 1, maxBrowsers: 2 },
    log: () => {},
  });
  const key = launchKey();
  const sockets: WebSocket[] = [];
  function peer(role: "browser" | "connector") {
    const events = new EventEmitter();
    const messages: unknown[] = [];
    const frames: Buffer[] = [];
    const greetings: string[] = [];
    let socket: WebSocket;
    let send: OwnerSend;
    const stop = ownerLink(
      key,
      role,
      {
        ready(reply) {
          send = reply;
          events.emit("ready");
        },
        receive(value) {
          messages.push(value);
          events.emit("message");
        },
        offline: () => events.emit("offline"),
        expired: () => events.emit("error", new Error("Link expired")),
      },
      () => {
        socket = new WebSocket(
          `ws://127.0.0.1:${relay.port}/api/agent-control`,
        );
        sockets.push(socket);
        const transmit = socket.send.bind(socket);
        socket.send = (data) => {
          if (typeof data === "string") greetings.push(data);
          if (data instanceof Uint8Array) frames.push(Buffer.from(data));
          transmit(data);
        };
        return socket;
      },
    );
    return {
      stop,
      messages,
      frames,
      greetings,
      get socket() {
        return socket;
      },
      get send() {
        return send;
      },
      wait: (event: LinkEvent) => once(events, event, { signal: t.signal }),
    };
  }
  const browser = peer("browser");
  const connector = peer("connector");
  t.after(async () => {
    browser.stop();
    connector.stop();
    await relay.close();
    assert.equal(relay.server.listening, false);
  });
  const both = (event: LinkEvent) =>
    Promise.all([browser.wait(event), connector.wait(event)]);
  await both("ready");
  const address = await ticket(key);
  assert.deepEqual(browser.greetings, ["browser." + address]);
  assert.deepEqual(connector.greetings, ["connector." + address]);
  return { browser, connector, both, sockets };
}

test(
  "owner links reject a replay both before and after reconnecting with the same ticket",
  { timeout: 5000 },
  async (t) => {
    const { browser, connector, both, sockets } = await pair(t);
    const request = {
      id: 1,
      action: { type: "sessions", query: "private project" },
    };
    const firstSend = browser.send;
    const received = connector.wait("message");
    firstSend(request);
    await received;
    const record = browser.frames.at(-1)!;
    assert.ok(!record.includes("private project"));
    assert.deepEqual(connector.messages, [request]);

    const offline = both("offline");
    const reconnected = both("ready");
    browser.socket.send(record);
    await offline;
    await reconnected;
    assert.deepEqual(connector.messages, [request]);
    assert.equal(sockets.length, 4);
    assert.equal(browser.greetings[1], browser.greetings[0]);
    assert.equal(connector.greetings[1], connector.greetings[0]);

    // A caller holding an obsolete send handle must not repeat its action.
    firstSend(request);
    const update = { state: { status: "approved" } };
    const delivered = browser.wait("message");
    connector.send(update);
    await delivered;
    assert.deepEqual(browser.messages, [update]);
    // This is the first browser application record again. The ordinal now
    // matches, so rejecting it depends on the fresh handshake challenges.
    const closed = both("offline");
    browser.socket.send(record);
    await closed;
    assert.deepEqual(connector.messages, [request]);
    assert.ok(sockets.every((ws) => ws.readyState === WebSocket.CLOSED));
  },
);

test(
  "a modified connector record closes both links before delivering any state",
  { timeout: 5000 },
  async (t) => {
    const { browser, connector, both } = await pair(t);
    const socket = connector.socket;
    const transmit = socket.send.bind(socket);
    // Change the tag in transit, keeping the expected sender and ordinal.
    let modified = false;
    socket.send = (data) => {
      if (data instanceof Uint8Array) {
        data[data.length - 1] ^= 1;
        modified = true;
      }
      transmit(data);
    };
    const closed = both("offline");
    connector.send({ state: { status: "approved" } });
    await closed;
    assert.ok(modified);
    assert.deepEqual(browser.messages, []);
    assert.deepEqual(connector.messages, []);
  },
);

test(
  "stopping the browser link closes both transports and disables the old sender",
  { timeout: 5000 },
  async (t) => {
    const { browser, connector, sockets } = await pair(t);
    const closed = sockets.map((socket) => once(socket, "close"));
    const offline = connector.wait("offline");
    const sent = browser.frames.length;
    browser.stop();
    browser.send({ id: 2, action: { type: "sessions", query: "" } });
    await Promise.all([...closed, offline]);
    connector.stop();
    assert.equal(browser.frames.length, sent);
    assert.deepEqual(connector.messages, []);
    assert.ok(sockets.every((ws) => ws.readyState === WebSocket.CLOSED));
  },
);
