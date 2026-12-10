import assert from "node:assert/strict";
import { on, once } from "node:events";
import { test } from "node:test";
import { WebSocket } from "ws";
import { createRelay, type Relay } from "../src/relay/relay.js";
import * as relayRuntime from "../src/relay/relay.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createRouteOwnership,
  routeTokenForSecret,
} from "../src/relay/route-ownership.js";

async function host(
  relay: Relay,
  key?: string,
  forwarded?: string,
): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${relay.port}/host`, {
    headers: {
      ...(key ? { "x-relay-key": key } : {}),
      ...(forwarded ? { "x-forwarded-for": forwarded } : {}),
    },
  });
  await once(socket, "open");
  return socket;
}
async function claim(socket: WebSocket, route: object) {
  const messages = on(socket, "message", {
    signal: AbortSignal.timeout(2000),
    close: ["close"],
  });
  try {
    socket.send(
      JSON.stringify({ v: 1, type: "register", tokens: [], routes: [route] }),
    );
    for await (const [data] of messages) {
      const frame = JSON.parse(String(data));
      if (frame.type === "registered" || frame.type === "register_rejected") {
        return frame;
      }
    }
    throw new Error("relay closed before acknowledging the route");
  } finally {
    await messages.return?.();
  }
}
async function rejected(relay: Relay, key?: string, forwarded?: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${relay.port}/host`, {
    headers: {
      ...(key ? { "x-relay-key": key } : {}),
      ...(forwarded ? { "x-forwarded-for": forwarded } : {}),
    },
  });
  socket.on("error", () => {});
  return new Promise<number>((resolve) =>
    socket.on("unexpected-response", (_, response) => {
      response.resume();
      socket.terminate();
      resolve(response.statusCode!);
    }),
  );
}

test("configuration fails closed and ownership secrets are canonical", () => {
  assert.throws(() => createRelay({}), /RELAY_KEY/);
  assert.throws(
    () => createRelay({ authMode: "invalid" as "open" }),
    /AUTH_MODE/,
  );
  assert.throws(
    () => createRelay({ authMode: "open", limits: { maxHosts: 0 } }),
    /limit/,
  );
  assert.throws(
    () =>
      createRelay({ authMode: "open", trustedProxyAddresses: ["127.0.0.0/8"] }),
    /trusted proxy address/,
  );
  assert.equal(routeTokenForSecret("x"), null);
  const ownership = createRouteOwnership();
  assert.equal(ownership.token.length, 45);
  assert.equal(routeTokenForSecret(ownership.ownershipSecret), ownership.token);
});

test("open discovery, ownership rejection, disconnect and restart continuity", async () => {
  let relay = await createRelay({ port: 0, authMode: "open", log: () => {} });
  try {
    const capabilities = await (
      await fetch(`http://127.0.0.1:${relay.port}/.well-known/paseo-rooms`)
    ).json();
    assert.equal(capabilities.registration, "open");
    assert.equal(capabilities.registrationAck, true);
    const first = await host(relay);
    const second = await host(relay);
    const ownership = createRouteOwnership();
    const route = { ...ownership, protocol: 2 };
    assert.equal(
      (await claim(first, { token: "A".repeat(43), protocol: 2 })).reason,
      "ownership",
    );
    assert.equal((await claim(first, route)).type, "registered");
    assert.equal(
      (await claim(second, { token: route.token, protocol: 2 })).reason,
      "ownership",
    );
    assert.equal((await claim(second, route)).type, "register_rejected");
    first.terminate();
    await once(first, "close");
    // A ping orders the next claim after server teardown processing.
    const pong = once(second, "pong");
    second.ping();
    await pong;
    assert.equal((await claim(second, route)).type, "registered");
    await relay.close();
    relay = await createRelay({ port: 0, authMode: "open", log: () => {} });
    const restarted = await host(relay);
    assert.equal(
      (await claim(restarted, { token: route.token, protocol: 2 })).reason,
      "ownership",
    );
    assert.equal((await claim(restarted, route)).type, "registered");
  } finally {
    await relay.close();
  }
});

test("key mode retains legacy routes but protects ownership namespace from downgrade", async () => {
  const relay = await createRelay({
    port: 0,
    relayKey: "private",
    log: () => {},
  });
  try {
    assert.equal(await rejected(relay), 401);
    assert.equal(await rejected(relay, "wrong"), 401);
    const owner = await host(relay, "private");
    assert.equal(
      (await claim(owner, { token: "A".repeat(43), protocol: 2 })).type,
      "registered",
    );
    const route = createRouteOwnership();
    assert.equal(
      (await claim(owner, { ...route, protocol: 1 })).reason,
      "ownership",
    );
    assert.equal(
      (await claim(owner, { ...route, protocol: 2 })).type,
      "registered",
    );
  } finally {
    await relay.close();
  }
});

test("cumulative route and host limits cannot be bypassed by batches or forged forwarding", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    limits: { maxRoutesPerHost: 1, maxHostsPerSource: 1 },
  });
  try {
    const owner = await host(relay);
    assert.equal(
      (await claim(owner, { ...createRouteOwnership(), protocol: 2 })).type,
      "registered",
    );
    assert.equal(
      (await claim(owner, { ...createRouteOwnership(), protocol: 2 })).reason,
      "capacity",
    );
    assert.equal(await rejected(relay, undefined, "192.0.2.1"), 503);
  } finally {
    await relay.close();
  }
});

test("failed host attempts consume admission budget and shutdown blocks admissions", async () => {
  const relay = await createRelay({
    port: 0,
    relayKey: "private",
    log: () => {},
    limits: { attemptsPerMinute: 2 },
  });
  try {
    assert.equal(await rejected(relay, "wrong"), 401);
    assert.equal(await rejected(relay, "wrong"), 401);
    assert.equal(await rejected(relay, "private"), 429);
  } finally {
    await relay.close();
  }
  const stopped = await createRelay({
    port: 0,
    authMode: "open",
    admissionEnabled: false,
    log: () => {},
  });
  try {
    assert.equal(await rejected(stopped), 503);
  } finally {
    await stopped.close();
  }
});

test("message budgets terminate flooding hosts", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    limits: { messagesPerMinute: 2 },
  });
  try {
    const owner = await host(relay);
    const closed = once(owner, "close");
    owner.send("{}");
    owner.send("{}");
    owner.send("{}");
    await closed;
  } finally {
    await relay.close();
  }
});

test("browser capacity and idle lifetime release admission slots", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    limits: { maxBrowsersPerRoute: 1, browserIdleMs: 40 },
  });
  try {
    const owner = await host(relay);
    const route = createRouteOwnership();
    await claim(owner, { ...route, protocol: 2 });
    const url = `ws://127.0.0.1:${relay.port}/v2/rooms/${route.token}/ws`;
    const browser = new WebSocket(url);
    await once(browser, "open");
    const closed = once(browser, "close");
    const extra = new WebSocket(url);
    extra.on("error", () => {});
    const status = await new Promise<number>((resolve) =>
      extra.on("unexpected-response", (_, response) => {
        response.resume();
        extra.terminate();
        resolve(response.statusCode!);
      }),
    );
    assert.equal(status, 503);
    await closed;
    const replacement = new WebSocket(url);
    await once(replacement, "open");
    replacement.terminate();
  } finally {
    await relay.close();
  }
});

test("host limits from environment retain defaults and reject invalid values", () => {
  assert.deepEqual(relayRuntime.hostLimitsFromEnvironment({}), {
    maxHosts: 256,
    maxHostsPerSource: 32,
  });
  assert.deepEqual(
    relayRuntime.hostLimitsFromEnvironment({
      RELAY_MAX_HOSTS: "512",
      RELAY_MAX_HOSTS_PER_SOURCE: "48",
    }),
    { maxHosts: 512, maxHostsPerSource: 48 },
  );
  for (const name of ["RELAY_MAX_HOSTS", "RELAY_MAX_HOSTS_PER_SOURCE"]) {
    for (const value of [
      "",
      "0",
      "-1",
      "1.5",
      "NaN",
      "Infinity",
      "1e3",
      "9007199254740992",
    ]) {
      assert.throws(
        () => relayRuntime.hostLimitsFromEnvironment({ [name]: value }),
        new RegExp(name),
      );
    }
  }
});

test("deployment capacity preflight agrees with the runtime parser", () => {
  const validator = fileURLToPath(
    new URL("../deploy/validate-capacity.sh", import.meta.url),
  );
  for (const name of ["RELAY_MAX_HOSTS", "RELAY_MAX_HOSTS_PER_SOURCE"]) {
    for (const value of [
      "1",
      "32",
      "00032",
      "9007199254740991",
      "",
      "0",
      "-1",
      "1.5",
      "1e3",
      "NaN",
      "Infinity",
      "9007199254740992",
      "9007199254740993",
      "1\n2",
      " 32",
      "32 ",
    ]) {
      const limits = {
        RELAY_MAX_HOSTS: "256",
        RELAY_MAX_HOSTS_PER_SOURCE: "32",
        [name]: value,
      };
      let valid = true;
      try {
        relayRuntime.hostLimitsFromEnvironment(limits);
      } catch {
        valid = false;
      }
      const result = spawnSync("sh", [validator], {
        encoding: "utf8",
        env: { ...process.env, ...limits },
      });
      assert.ifError(result.error);
      assert.equal(
        result.status === 0,
        valid,
        `${name}=${JSON.stringify(value)}: ${result.stderr}`,
      );
      if (!valid) assert.match(result.stderr, new RegExp(name));
    }
  }
});

test("a trusted proxy isolates sources and ignores spoofed forwarding prefixes", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    // The IPv4 entry must match an IPv4-mapped IPv6 socket address too.
    trustedProxyAddresses: ["127.0.0.1"],
    limits: { maxHostsPerSource: 1, maxHosts: 3 },
  });
  try {
    const attacker = await host(relay, undefined, "203.0.113.99, 192.0.2.1");
    assert.equal(
      (await claim(attacker, { ...createRouteOwnership(), protocol: 2 })).type,
      "registered",
    );
    assert.equal(
      await rejected(relay, undefined, "203.0.113.88, 192.0.2.1"),
      503,
    );
    const colleague = await host(relay, undefined, "198.51.100.4, 192.0.2.2");
    assert.equal(
      (await claim(colleague, { ...createRouteOwnership(), protocol: 2 })).type,
      "registered",
    );
    await host(relay, undefined, "192.0.2.3");
    assert.equal(await rejected(relay, undefined, "192.0.2.4"), 503);
  } finally {
    await relay.close();
  }
});

test("only configured immediate proxies can supply a forwarded source", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    trustedProxyAddresses: ["::ffff:127.0.0.1", "127.0.0.1"],
    limits: { maxHostsPerSource: 1 },
  });
  try {
    await host(relay, undefined, "192.0.2.1");
    await host(relay, undefined, "192.0.2.2");
    assert.equal(await rejected(relay, undefined, "192.0.2.1"), 503);
    await host(relay, undefined, "2001:db8::1");
    assert.equal(await rejected(relay, undefined, "::ffff:192.0.2.1"), 503);
    assert.equal(
      await rejected(relay, undefined, "2001:0db8:0:0:0:0:0:1"),
      503,
    );
    await host(relay, undefined, "192.0.2.3, invalid");
    assert.equal(await rejected(relay), 503);
  } finally {
    await relay.close();
  }
});

test("empty hosts have a bounded idle lifetime", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    limits: { emptyHostIdleMs: 30 },
  });
  try {
    const idle = await host(relay);
    await once(idle, "close");
  } finally {
    await relay.close();
  }
});

test("guest aggregate flooding does not disconnect the victim host or its other routes", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    limits: { messagesPerMinute: 3 },
  });
  try {
    const owner = await host(relay);
    const route = createRouteOwnership();
    await claim(owner, { ...route, protocol: 2 });
    const other = createRouteOwnership();
    await claim(owner, { ...other, protocol: 2 });
    const url = `ws://127.0.0.1:${relay.port}/v2/rooms/${route.token}/ws`;
    const attackers = [new WebSocket(url), new WebSocket(url)];
    await Promise.all(attackers.map((socket) => once(socket, "open")));
    const record = JSON.stringify({ v: 2, type: "handshake", data: "YQ" });
    attackers[0].send(record);
    attackers[0].send(record);
    const closed = once(attackers[1], "close");
    attackers[1].send(record);
    attackers[1].send(record);
    await closed;
    assert.equal(owner.readyState, WebSocket.OPEN);
    assert.equal(
      (await claim(owner, { ...other, protocol: 2 })).type,
      "registered",
    );
    attackers[0].terminate();
  } finally {
    await relay.close();
  }
});

test("global saturation preserves host liveness and registration control", async () => {
  const relay = await createRelay({
    port: 0,
    authMode: "open",
    log: () => {},
    pingIntervalMs: 10,
    limits: { totalBytesPerMinute: 1 },
  });
  try {
    const owner = await host(relay);
    owner.on("message", (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === "ping")
        owner.send(JSON.stringify({ v: 1, type: "pong", t: frame.t }));
    });
    const route = createRouteOwnership();
    await claim(owner, { ...route, protocol: 2 });
    const browser = new WebSocket(
      `ws://127.0.0.1:${relay.port}/v2/rooms/${route.token}/ws`,
    );
    await once(browser, "open");
    const closed = once(browser, "close");
    browser.send(JSON.stringify({ v: 2, type: "handshake", data: "YQ" }));
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 70));
    assert.equal(owner.readyState, WebSocket.OPEN);
  } finally {
    await relay.close();
  }
});

test("open v2 hosts cannot reach legacy HTTP response forwarding", async () => {
  const relay = await createRelay({ port: 0, authMode: "open", log: () => {} });
  try {
    const socket = await host(relay);
    const route = { ...createRouteOwnership(), protocol: 2 };
    assert.equal((await claim(socket, route)).type, "registered");
    const response = await fetch(
      `http://127.0.0.1:${relay.port}/api/rooms/${route.token}`,
    );
    assert.equal(response.status, 404);
    socket.send(
      JSON.stringify({
        v: 1,
        type: "http_response",
        id: "1",
        status: 99999,
        headers: { "bad name": "bad\r\nvalue" },
        bodyB64: "",
      }),
    );
    assert.equal(
      (await claim(socket, { ...createRouteOwnership(), protocol: 2 })).type,
      "registered",
    );
    socket.close();
  } finally {
    await relay.close();
  }
});
