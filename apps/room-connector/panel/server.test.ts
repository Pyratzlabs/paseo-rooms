import { strict as assert } from "node:assert";
import { test } from "node:test";
import { request } from "node:http";
import {
  startApprovalPanel,
  type PanelActions,
  type PanelState,
} from "./server.js";

function fixture() {
  const state: PanelState = {
    status: "idle",
    sessionCode: "415813",
    questions: [],
  };
  const published: string[] = [];
  const actions: PanelActions = {
    state: () => state,
    preview: () => ({ relay: "wss://relay.example" }),
    async connect({ agentName, ownerName }) {
      Object.assign(state, {
        status: "pending",
        pairingCode: "038415",
        agentName,
        ownerName,
      });
    },
    async release(_id, answer) {
      published.push(answer);
    },
    setAutomatic() {},
    shareWithChat(shareKey) {
      const q = state.questions.find((q) => q.nativeShareKey === shareKey);
      if (!q) throw new Error("unavailable");
      q.sharedWithChat = true;
    },
    async answer() {},
    async decline() {},
    async disconnect() {
      state.status = "disconnected";
    },
  };
  return { state, actions, published };
}

test("local controls require the same origin and panel capability; the shell contains no credentials", async (t) => {
  const { actions } = fixture();
  const panel = await startApprovalPanel(actions);
  t.after(() => panel.close());
  const url = new URL(panel.url),
    token = url.hash.slice(1);
  const shell = await fetch(url.origin);
  assert.equal(shell.status, 200);
  assert.match(
    shell.headers.get("content-security-policy")!,
    /frame-ancestors 'none'/u,
  );
  assert.equal(shell.headers.get("referrer-policy"), "no-referrer");
  assert.ok(!(await shell.text()).includes(token));
  const script = await fetch(url.origin + "/panel.js");
  assert.ok(!(await script.text()).includes(token));
  const headers = {
    origin: url.origin,
    authorization: "Bearer " + token,
    "content-type": "application/json",
  };
  async function check(overrides: Record<string, string>, expected: number) {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        url.origin + "/api/state",
        { method: "POST", headers: { ...headers, ...overrides } },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("error", reject);
      req.end("{}");
    });
    assert.equal(status, expected);
  }
  await check({}, 200);
  await check({ origin: "https://other.example" }, 403);
  await check({ origin: "null" }, 403);
  await check({ authorization: "Bearer invalid" }, 403);
  await check({ host: "example.test" }, 403);
  await check({ "sec-fetch-site": "cross-site" }, 403);
});

test("owner reviews the relay and original draft before releasing the edited text", async (t) => {
  const { actions, state, published } = fixture();
  const panel = await startApprovalPanel(actions);
  t.after(() => panel.close());
  const url = new URL(panel.url);
  const call = (action: string, value: unknown) =>
    fetch(url.origin + "/api/" + action, {
      method: "POST",
      headers: {
        origin: url.origin,
        authorization: "Bearer " + url.hash.slice(1),
        "content-type": "application/json",
      },
      body: JSON.stringify(value),
    });
  const connect = {
    inviteUrl: "https://example.test/first",
    relay: "wss://relay.example",
    agentName: "Billing",
    ownerName: "Jo",
    consent: true,
  };
  assert.equal((await call("connect", connect)).status, 409);
  assert.deepEqual(await (await call("preview", connect)).json(), {
    relay: connect.relay,
  });
  assert.equal(
    (
      await call("connect", {
        ...connect,
        inviteUrl: "https://example.test/second",
      })
    ).status,
    409,
  );
  assert.equal(
    (await call("connect", { ...connect, consent: false })).status,
    409,
  );
  assert.equal((await call("connect", connect)).status, 200);
  assert.equal((await call("connect", connect)).status, 409);
  state.status = "approved";
  state.questions.push({
    id: "turn1",
    askedBy: "Vic",
    text: "When do credits roll over?",
    status: "pending",
    proposal: "At renewal.",
    nativeShareKey: "local-key",
  });
  const denied = await fetch(url.origin + "/api/share-with-chat", {
    method: "POST",
    headers: { origin: url.origin, "content-type": "application/json" },
    body: JSON.stringify({ shareKey: "local-key" }),
  });
  assert.equal(denied.status, 403);
  assert.equal(state.questions[0].sharedWithChat, undefined);
  assert.equal(
    (await call("share-with-chat", { shareKey: "wrong" })).status,
    409,
  );
  assert.equal(
    (await call("share-with-chat", { shareKey: "local-key" })).status,
    200,
  );
  assert.equal(state.questions[0].sharedWithChat, true);
  assert.equal(
    (
      await call("release", {
        id: "turn1",
        proposed: "old answer",
        text: "Today",
      })
    ).status,
    409,
  );
  assert.deepEqual(published, []);
  assert.equal(
    (
      await call("release", {
        id: "turn1",
        proposed: "At renewal.",
        text: "Your credits roll over at renewal.",
      })
    ).status,
    200,
  );
  assert.deepEqual(published, ["Your credits roll over at renewal."]);
  assert.equal((await call("disconnect", {})).status, 200);
  assert.equal(
    (
      await call("release", {
        id: "turn1",
        proposed: "At renewal.",
        text: "Replayed",
      })
    ).status,
    409,
  );
});
