import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
  persistSecureRoomIdentity,
  forgetRoomIdentity,
  queueRoomDeparture,
  queueAgentRemoval,
  readSecureRoomIdentity,
  scrubHostTicket,
  roomAlertStorageKey,
} from "../web/src/secure-invite.js";

const routeId = `o_${"r".repeat(43)}`;
const roomUrl = `https://rooms.example/paseo-rooms/r/${routeId}?view=room`;
const fragment =
  "#v=2&i=synthetic-secret&hp=synthetic-key&relay=https%3A%2F%2Frelay.example";

function browser(t: TestContext) {
  const url = new URL(roomUrl + fragment);
  const storage = new Map<string, string>();
  const history = {
    state: { unrelated: { kept: true } } as unknown,
    replaceState(state: unknown, _unused: string, path: string) {
      this.state = state;
      url.href = new URL(path, url).href;
    },
  };
  const sessionStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  };
  for (const [key, value] of Object.entries({
    location: url,
    history,
    sessionStorage,
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return { url, storage, history, sessionStorage };
}

test("a private launch ticket never enters a guest invite, history state or browser storage", (t) => {
  const { url, history, storage } = browser(t);
  const ticket = "t".repeat(43);
  url.href =
    "https://paseo-rooms.pyratz.com/r/" +
    routeId +
    "#v=2&i=guest&hp=public&relay=wss://paseo-rooms.pyratz.com&hostTicket=" +
    ticket;
  const initial = readSecureRoomIdentity(routeId);
  assert.ok(initial.invite);
  assert.equal(initial.hostTicket, ticket);
  assert.equal(initial.name, null);
  url.hash += "&namedHost=1";
  assert.equal(readSecureRoomIdentity(routeId).name, "Host");
  assert.ok(!JSON.stringify(initial.invite).includes(ticket));
  scrubHostTicket();
  assert.ok(!url.href.includes(ticket));
  assert.ok(!url.href.includes("namedHost"));
  assert.equal(readSecureRoomIdentity(routeId).name, null);
  persistSecureRoomIdentity(initial.invite, "Robin");
  assert.equal(storage.size, 1);
  assert.ok(
    !JSON.stringify([history.state, ...storage.values()]).includes(ticket),
  );
  assert.equal(readSecureRoomIdentity(routeId).hostTicket, undefined);
});

test("the same history entry restores its encrypted invite and accepted name after refresh", (t) => {
  const { url, history, storage } = browser(t);
  const initial = readSecureRoomIdentity(routeId);
  assert.ok(initial.invite);
  assert.equal(initial.invite.relayOrigin, "wss://relay.example");
  assert.equal(initial.name, null);

  persistSecureRoomIdentity(initial.invite);
  assert.equal(url.href, roomUrl);
  assert.equal(storage.size, 1);
  assert.equal(
    JSON.stringify(history.state).includes("synthetic-secret"),
    false,
  );
  assert.equal(JSON.stringify(history.state).includes("synthetic-key"), false);
  assert.deepEqual((history.state as { unrelated: unknown }).unrelated, {
    kept: true,
  });
  assert.deepEqual(readSecureRoomIdentity(routeId), initial);

  persistSecureRoomIdentity(initial.invite, "Ada");
  persistSecureRoomIdentity(initial.invite);
  assert.deepEqual(readSecureRoomIdentity(routeId), {
    invite: initial.invite,
    name: "Ada",
    missingInvite: false,
  });
});

test("a plain new navigation or a different path cannot reuse a stored invite", (t) => {
  const { url, history } = browser(t);
  const { invite } = readSecureRoomIdentity(routeId);
  assert.ok(invite);
  persistSecureRoomIdentity(invite, "Ada");
  const previousState = history.state;

  url.pathname = `/r/${routeId}`;
  assert.equal(readSecureRoomIdentity(routeId).missingInvite, true);

  url.href = roomUrl;
  history.state = null;
  assert.deepEqual(readSecureRoomIdentity(routeId), {
    invite: null,
    name: null,
    missingInvite: true,
  });
  assert.equal(readSecureRoomIdentity("r".repeat(43)).missingInvite, false);

  history.state = previousState;
  assert.equal(readSecureRoomIdentity(routeId).name, "Ada");
});

test("an explicit fragment always takes priority over saved entry state", (t) => {
  const { url } = browser(t);
  const { invite } = readSecureRoomIdentity(routeId);
  assert.ok(invite);
  persistSecureRoomIdentity(invite, "Ada");

  url.hash = "#v=2&i=replacement-secret&hp=replacement-key";
  const replacement = readSecureRoomIdentity(routeId);
  assert.equal(replacement.invite?.inviteSecret, "replacement-secret");
  assert.equal(replacement.name, null);

  // A stale welcome from the original invite cannot remove the new fragment.
  persistSecureRoomIdentity(invite, "Ada");
  assert.equal(url.hash, "#v=2&i=replacement-secret&hp=replacement-key");

  for (const fragment of ["#", "#v=2&i=incomplete", "#v=1"]) {
    url.href = roomUrl + fragment;
    assert.deepEqual(readSecureRoomIdentity(routeId), {
      invite: null,
      name: null,
      missingInvite: true,
    });
  }
});

test("stored invites revalidate the relay and a missing entry requires the original invite", (t) => {
  const { storage } = browser(t);
  const { invite } = readSecureRoomIdentity(routeId);
  assert.ok(invite);
  persistSecureRoomIdentity(invite);
  const [key, raw] = [...storage][0];
  const stored = JSON.parse(raw);
  stored.invite.relayOrigin = "https://relay.example/";
  storage.set(key, JSON.stringify(stored));
  assert.equal(
    readSecureRoomIdentity(routeId).invite?.relayOrigin,
    "wss://relay.example",
  );
  stored.invite.relayOrigin = "ws://remote.example";
  storage.set(key, JSON.stringify(stored));
  assert.equal(readSecureRoomIdentity(routeId).missingInvite, true);
  storage.set(key, "corrupt data");
  assert.equal(readSecureRoomIdentity(routeId).missingInvite, true);
  storage.delete(key);
  assert.equal(readSecureRoomIdentity(routeId).missingInvite, true);
});

test("a blocked storage write or history update leaves the original fragment usable", (t) => {
  const { url, history, sessionStorage, storage } = browser(t);
  const { invite } = readSecureRoomIdentity(routeId);
  assert.ok(invite);

  const setItem = sessionStorage.setItem;
  sessionStorage.setItem = () => {
    throw new Error("storage disabled");
  };
  persistSecureRoomIdentity(invite);
  assert.equal(url.hash, fragment);
  assert.deepEqual(readSecureRoomIdentity(routeId).invite, invite);

  sessionStorage.setItem = () => storage;
  persistSecureRoomIdentity(invite);
  assert.equal(url.hash, fragment);

  sessionStorage.setItem = setItem;
  history.replaceState = () => {
    throw new Error("history disabled");
  };
  persistSecureRoomIdentity(invite);
  assert.equal(url.hash, fragment);
  assert.deepEqual(readSecureRoomIdentity(routeId).invite, invite);
  assert.equal(storage.size, 0);
});

test("offline member actions survive refresh; confirmed leave wipes this history entry", (t) => {
  const { storage, url, history } = browser(t);
  const { invite } = readSecureRoomIdentity(routeId);
  assert.ok(invite);
  const secret = "m".repeat(43);
  persistSecureRoomIdentity(invite, "Ada", secret);
  assert.equal(readSecureRoomIdentity(routeId).participantSecret, secret);
  assert.equal(JSON.stringify(history.state).includes(secret), false);
  queueAgentRemoval(routeId, "agent_1234567890123456");
  const marker = roomAlertStorageKey(routeId, "reading-point");
  assert.ok(marker);
  storage.set(marker, "opaque-marker");
  queueRoomDeparture(routeId);
  persistSecureRoomIdentity(invite, "Ada", secret);
  assert.equal(readSecureRoomIdentity(routeId).leaving, true);
  assert.equal(
    readSecureRoomIdentity(routeId).pendingRemoval,
    "agent_1234567890123456",
  );
  forgetRoomIdentity(routeId);
  assert.equal(storage.size, 0);
  assert.equal(readSecureRoomIdentity(routeId).left, true);
  url.hash = fragment;
  assert.equal(readSecureRoomIdentity(routeId).left, undefined);
  assert.equal(readSecureRoomIdentity(routeId).name, null);
  url.hash += "&owner=" + "a".repeat(43);
  assert.equal(readSecureRoomIdentity(routeId).agentOnly, true);
});

for (const reason of ["revoked", "forgotten"] as const) {
  test(`a ${reason} invitation stays cleared on refresh without losing the exit reason`, (t) => {
    const { url, storage } = browser(t);
    const { invite } = readSecureRoomIdentity(routeId);
    assert.ok(invite);
    persistSecureRoomIdentity(invite, "Ada", "m".repeat(43));
    queueRoomDeparture(routeId);
    forgetRoomIdentity(routeId, reason);
    assert.equal(storage.size, 0);
    const exit = readSecureRoomIdentity(routeId);
    assert.equal(exit.left, true);
    assert.equal(exit.exitReason, reason);
    assert.equal(exit.invite, null);
    assert.equal(exit.participantSecret, undefined);
    url.hash = fragment;
    persistSecureRoomIdentity(invite);
    assert.equal(readSecureRoomIdentity(routeId).exitReason, undefined);
  });
}
