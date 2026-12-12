import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { Readable } from "node:stream";
import { createRelay } from "../../relay-web/src/relay/relay.js";
import { handoffStore } from "../../relay-web/src/relay/handoff.js";
import {
  HANDOFF_ENDPOINT,
  HANDOFF_ORIGIN,
  HANDOFF_TTL,
  launchKey,
  sealJoin,
  openJoin,
  ticket,
} from "../../relay-web/src/relay/connector-handoff.js";
import { prepareLaunch } from "../../relay-web/web/src/launch-connector.js";
import { promptJoin, readLaunchKey, receiveJoin } from "../src/join.js";

const relay = "wss://paseo-rooms.pyratz.com";
const invite = {
  routeId: "o_" + launchKey(),
  hostPublicKey: randomBytes(32).toString("base64"),
  inviteSecret: launchKey(),
  ownerKey: launchKey(),
};

test("a Mac launch transfers only the personal agent capability, encrypted and single-use", async (t) => {
  const local = await createRelay({ port: 0, authMode: "open", log: () => {} });
  t.after(() => local.close());
  const address = "http://127.0.0.1:" + local.port + HANDOFF_ENDPOINT;
  let upload = "";
  const request: typeof fetch = async (url, opts) => {
    const body = String(opts?.body);
    assert.equal(opts?.method, "POST");
    assert.equal(opts?.redirect, "error");
    if (body.includes(".")) {
      upload = body;
      assert.equal(url, HANDOFF_ENDPOINT);
      assert.equal(opts?.credentials, "omit");
    } else assert.equal(url, HANDOFF_ORIGIN + HANDOFF_ENDPOINT);
    const response = await fetch(address, opts);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  };
  for (const provider of ["codex", "claude"] as const) {
    const { url, ready } = prepareLaunch(
      invite,
      relay,
      "Storage review",
      "Alex",
      provider,
      HANDOFF_ORIGIN,
      request,
    );
    const key = new URL(url).pathname.slice(1);
    assert.equal(url, "paseorooms://join/" + key);
    await ready;
    assert.equal(upload.split(".")[0], await ticket(key));
    for (const secret of [
      key,
      "Storage review",
      invite.inviteSecret,
      invite.ownerKey,
      invite.routeId,
    ]) {
      assert(!upload.includes(secret));
    }
    const join = await receiveJoin(key, request);
    assert.equal(join.provider, provider);
    assert.equal(join.ownerName, "Alex");
    assert.equal(join.room, "Storage review");
    assert(!join.inviteUrl.includes(invite.inviteSecret));
    const hash = new URLSearchParams(new URL(join.inviteUrl).hash.slice(1));
    assert.equal(hash.get("owner"), invite.ownerKey);
    assert.equal(hash.get("i"), invite.ownerKey);
    await assert.rejects(receiveJoin(key, request), /new connection/);
    const duplicate = await fetch(address, {
      method: "POST",
      headers: { "content-type": "application/octet-stream" },
      body: upload,
    });
    assert.equal(duplicate.status, 409);
  }
  assert.equal(
    (await fetch(address, { method: "POST", body: "invalid" })).status,
    403,
  );
});

test("launch is unavailable without an owner key or away from the trusted relay", () => {
  for (const [origin, target] of [
    ["https://example.org", relay],
    [HANDOFF_ORIGIN, "wss://example.org"],
  ]) {
    assert.throws(() =>
      prepareLaunch(invite, target, "Room", "Alex", "codex", origin),
    );
  }
  assert.throws(() =>
    prepareLaunch(
      { ...invite, ownerKey: undefined },
      relay,
      "Room",
      "Alex",
      "codex",
      HANDOFF_ORIGIN,
    ),
  );
});

test("unauthenticated, stale and misdirected launches fail closed", async (t) => {
  const key = launchKey();
  const [, data] = (
    await sealJoin(key, {
      room: "Room",
      ownerName: "Alex",
      provider: "claude",
      inviteUrl: "https://example.org/r/" + invite.routeId,
    })
  ).split(".");
  await assert.rejects(receiveJoin(key, async () => new Response(data)));
  await assert.rejects(openJoin(launchKey(), data));
  await assert.rejects(
    openJoin(key, (data[0] === "B" ? "A" : "B") + data.slice(1)),
  );
  const now = Date.now();
  t.mock.method(Date, "now", () => now + HANDOFF_TTL + 1);
  await assert.rejects(openJoin(key, data), /Expired/);
});

test("rendezvous capacity includes used keys until expiry", () => {
  const store = handoffStore(1);
  const a = launchKey(),
    b = launchKey(),
    box = launchKey();
  assert.equal(store.exchange(a, 0)[0], 404);
  assert.equal(store.exchange(a + "." + box, 0)[0], 201);
  assert.deepEqual(store.exchange(a, 1), [200, box]);
  assert.equal(store.exchange(a, 2)[0], 410);
  assert.equal(store.exchange(b + "." + box, 3)[0], 429);
  assert.equal(store.exchange(b + "." + box, HANDOFF_TTL)[0], 201);
  assert.equal(store.exchange(b, 2 * HANDOFF_TTL)[0], 404);
});

test("the launcher accepts only a single fixed-size key on stdin", async () => {
  const key = launchKey();
  assert.equal(
    await readLaunchKey(Readable.from([Buffer.from(key), Buffer.from("\n")])),
    key,
  );
  for (const candidate of [key, "abc\n", key + "x\n", key + "\nmore"]) {
    await assert.rejects(
      readLaunchKey(Readable.from([Buffer.from(candidate)])),
      /Invalid/,
    );
  }
});

function fakeTerminal(...input: string[]) {
  return Object.assign(Readable.from(input.map((s) => Buffer.from(s))), {
    isRaw: false,
    setRawMode(enabled: boolean) {
      this.isRaw = enabled;
    },
  });
}

test("Terminal hides the code and retries invalid, multiline and expired pastes", async () => {
  const stale = launchKey();
  const key = launchKey();
  const input = fakeTerminal(
    "x".repeat(8192),
    "\r",
    key + "\necho unexpected\n",
    stale + "\n",
    key.slice(0, 10),
    key.slice(10),
    "\r",
  );
  const attempts: string[] = [];
  let status = "";
  const room = {
    room: "Room",
    ownerName: "Alex",
    provider: "claude" as const,
    inviteUrl: "private-invitation",
  };
  const result = await promptJoin(
    input,
    (message) => {
      if (message.includes("Paste the code")) assert.equal(input.isRaw, true);
      status += message;
    },
    async (code) => {
      attempts.push(code);
      if (code === stale) throw new Error("Expired " + stale);
      return room;
    },
  );
  assert.deepEqual(attempts, [stale, key]);
  assert.equal(result, room);
  assert.equal(input.isRaw, false);
  assert.match(status, /Invalid code/);
  assert.match(status, /fresh one-time code/);
  for (const secret of [key, stale, "echo unexpected", room.inviteUrl])
    assert.ok(!status.includes(secret));
});

test("cancelling the hidden prompt restores the terminal without connecting", async () => {
  for (const cancel of ["\x03", "\x04"]) {
    const input = fakeTerminal(launchKey(), cancel);
    let connected = false;
    assert.equal(
      await promptJoin(
        input,
        () => {},
        async () => {
          connected = true;
          throw new Error("Unexpected connection");
        },
      ),
      undefined,
    );
    assert.equal(connected, false);
    assert.equal(input.isRaw, false);
  }
});
