import assert from "node:assert/strict";
import { build } from "esbuild";
import test from "node:test";

// Exercise the public SDK for metadata and the correlated RPC for question answers.
const bundle = await build({
  stdin: {
    contents:
      'export * from "./paseo.ts"; export { calls, clearPending, setPending, instances, deferConnection, dispatchBehavior, restorePending } from "@getpaseo/client";',
    resolveDir: new URL("../src/", import.meta.url).pathname,
    loader: "ts",
  },
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
  plugins: [
    {
      name: "public-paseo-client",
      setup(builder) {
        builder.onResolve({ filter: /^@getpaseo\/client/ }, ({ path }) => ({
          path,
          namespace: "sdk",
        }));
        builder.onLoad({ filter: /.*/, namespace: "sdk" }, ({ path }) => ({
          contents:
            path === "@getpaseo/client"
              ? `
          export const calls = [];
          export const instances = [];
          let deferred = false;
          let deferredClose = false, deferredRefresh = false, deferredPermission = false;
          export function dispatchBehavior({ connect = false, close = false, refresh = false, permission = false } = {}) { deferred = connect; deferredClose = close; deferredRefresh = refresh; deferredPermission = permission; }
          export function deferConnection() { deferred = true; }
          export let pending = [{ id: "question", kind: "question", title: "Choose", actions: [{ id: "yes", label: "Yes", behavior: "allow" }] }];
          export function createPaseoClient(config) {
            calls.push("create");
            // SDK close stops transport retries without settling connect().
            let releaseConnection, finishRefresh, finishPermission;
            const connection = deferred ? new Promise(resolve => { releaseConnection = resolve; }) : Promise.resolve();
            deferred = false;
            const stallClose = deferredClose;
            const refreshReply = deferredRefresh ? new Promise(resolve => { finishRefresh = resolve; }) : Promise.resolve();
            const permissionReply = deferredPermission ? new Promise(resolve => { finishPermission = resolve; }) : Promise.resolve();
            const instance = { config, permissionCount: 0, refreshCount: 0, finishRefresh: () => finishRefresh?.(), finishPermission: () => finishPermission?.(), releaseConnection: () => releaseConnection?.(), closed: false, connect: () => connection, close: async () => {
              if (instance.closed) return;
              instance.closed = true;
              calls.push("close");
              if (stallClose) await new Promise(() => {});
            }, agents: { ref: (id) => ({
              refresh: async () => { instance.refreshCount++; await refreshReply; return { agent: { id, title:"Fixture",provider:"mock",status:"idle",pendingPermissions: pending } }; },
              respondToPermission: async (options) => { instance.permissionCount++; calls.push(options); await permissionReply; }
            }) } };
            instances.push(instance);
            return instance;
          }
          export function setPending(entries) { pending = entries; }
          export function clearPending() { pending = []; }
          export function restorePending() { pending = [{ id: "question", kind: "question", title: "Choose", actions: [{ id: "yes", label: "Yes", behavior: "allow" }] }]; }
        `
              : path === "@getpaseo/client/internal/daemon-client"
                ? `
          import { createPaseoClient } from "@getpaseo/client";
          export class DaemonClient {
            constructor(config) {
              const client = createPaseoClient(config);
              client.fetchAgent = ({ agentId }) => client.agents.ref(agentId).refresh();
              client.respondToPermissionAndWait = (agentId, requestId, response, timeout) => {
                client.permissionTimeout = timeout;
                return client.agents.ref(agentId).respondToPermission({ requestId, response });
              };
              return client;
            }
          }
        `
                : `throw new Error("Unexpected SDK import");`,
          loader: "js",
        }));
      },
    },
  ],
});
// The SDK fixture exports are deliberately accessed through the bundled module.
const source = bundle.outputFiles[0].text;
const adapter = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

test("validates answers and releases each isolated permission connection", async () => {
  assert.equal(
    await adapter.answerRoomQuestion("agent", "question", { actionId: "yes" }),
    true,
  );
  assert.deepEqual(adapter.calls, [
    "create",
    {
      requestId: "question",
      response: { behavior: "allow", selectedActionId: "yes" },
    },
    "close",
  ]);
  assert.equal(
    await adapter.answerRoomQuestion("agent", "question", {
      actionId: "invalid",
    }),
    false,
  );
  adapter.clearPending();
  assert.equal(
    await adapter.answerRoomQuestion("agent", "question", { actionId: "yes" }),
    false,
  );
  assert.equal(
    adapter.calls.filter((value) => value?.requestId).length,
    1,
    "invalid or stale answers never reach the daemon",
  );
  await adapter.closePaseoConnections();
  assert.equal(adapter.calls.at(-1), "close");
});

test("keeps the answer connection open until the daemon confirms the response", async () => {
  adapter.restorePending();
  adapter.dispatchBehavior({ permission: true });
  try {
    const answering = adapter.answerRoomQuestion("agent", "question", {
      actionId: "yes",
    });
    await new Promise((resolve) => setImmediate(resolve));
    const isolated = adapter.instances.at(-1);
    assert.equal(isolated.permissionCount, 1);
    assert.equal(isolated.permissionTimeout, 15_000);
    assert.equal(isolated.closed, false);
    isolated.finishPermission();
    assert.equal(await answering, true);
    assert.equal(isolated.closed, true);
  } finally {
    adapter.dispatchBehavior();
    await adapter.closePaseoConnections();
  }
});

test("question cancellation owns a private client and late refresh cannot mutate permissions", async () => {
  adapter.restorePending();
  await adapter.getAgentHandle("agent");
  const shared = adapter.instances.at(-1);
  adapter.dispatchBehavior({ refresh: true, close: true });
  const controller = new AbortController();
  try {
    const answering = adapter.answerRoomQuestion(
      "agent",
      "question",
      { actionId: "yes" },
      controller.signal,
    );
    const rejected = assert.rejects(answering, /message_send_aborted/);
    await new Promise((resolve) => setImmediate(resolve));
    const isolated = adapter.instances.at(-1);
    assert.notEqual(isolated, shared);
    assert.equal(isolated.refreshCount, 1);
    controller.abort();
    await rejected;
    isolated.finishRefresh();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(isolated.permissionCount, 0);
    assert.equal(isolated.closed, true);
    assert.equal(shared.closed, false);
  } finally {
    adapter.dispatchBehavior();
    await adapter.closePaseoConnections();
  }
});

test("aborting a pending permission response settles without waiting for SDK completion", async () => {
  adapter.restorePending();
  adapter.dispatchBehavior({ permission: true, close: true });
  const controller = new AbortController();
  try {
    const answering = adapter.answerRoomQuestion(
      "agent",
      "question",
      { actionId: "yes" },
      controller.signal,
    );
    const rejected = assert.rejects(answering, /message_send_aborted/);
    await new Promise((resolve) => setImmediate(resolve));
    const isolated = adapter.instances.at(-1);
    assert.equal(isolated.permissionCount, 1);
    controller.abort();
    await rejected;
    assert.equal(isolated.closed, true);
    isolated.finishPermission();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(isolated.permissionCount, 1);
  } finally {
    adapter.dispatchBehavior();
    await adapter.closePaseoConnections();
  }
});

test("the relay adapter exposes no native dispatch and metadata reads leave pending requests alone", async () => {
  assert.equal("sendToAgent" in adapter, false);
  assert.equal("respondToPermission" in adapter, false);
  const start = adapter.calls.length;
  try {
    assert.deepEqual(await adapter.agentInfo("agent"), {
      title: "Fixture",
      status: "idle",
      provider: "mock",
    });
    assert.deepEqual(adapter.calls.slice(start), ["create"]);
    assert.equal(adapter.instances.at(-1).refreshCount, 1);
  } finally {
    await adapter.closePaseoConnections();
  }
});

test("concurrent observers share one connection and shutdown releases cached handles", async () => {
  const count = adapter.instances.length;
  adapter.deferConnection();
  try {
    const first = adapter.ensureConnected();
    const second = adapter.ensureConnected();
    assert.equal(adapter.instances.length, count + 1);
    const shared = adapter.instances.at(-1);
    assert.equal(shared.config.reconnect.enabled, true);
    assert.equal(adapter.isConnected(), false);
    shared.releaseConnection();
    assert.equal(await first, shared);
    assert.equal(await second, shared);
    assert.equal(adapter.isConnected(), true);
    const handle = await adapter.getAgentHandle("agent");
    assert.equal(await adapter.getAgentHandle("agent"), handle);
    await adapter.closePaseoConnections();
    assert.equal(shared.closed, true);
    assert.equal(adapter.isConnected(), false);
    assert.notEqual(await adapter.getAgentHandle("agent"), handle);
    assert.equal(adapter.instances.length, count + 2);
  } finally {
    await adapter.closePaseoConnections();
  }
});

test("shutdown closes pending SDK connections and cancels retries", async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    adapter.deferConnection();
    const connecting = adapter.ensureConnected();
    const rejected = assert.rejects(
      connecting,
      /closed during connection|daemon connection stopped/,
    );
    const instance = adapter.instances.at(-1);
    assert.equal(instance.closed, false);
    await adapter.closePaseoConnections();
    assert.equal(
      instance.closed,
      true,
      "the in-flight SDK client must be closed",
    );
    await rejected;
    instance.releaseConnection();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(adapter.isConnected(), false);
  }
  assert.equal(
    adapter.instances.every((instance) => instance.closed),
    true,
  );
});

test("only a current validated question can accept native answers", async () => {
  const choice = {
    id: "pick",
    kind: "question",
    title: "Choose",
    actions: [{ id: "yes", label: "Yes", behavior: "allow" }],
  };
  const ask = {
    id: "ask",
    kind: "question",
    name: "request_user_input",
    provider: "codex",
    input: {
      questions: [
        {
          header: "Target",
          question: "Which target?",
          options: [{ label: "Web" }],
          isOther: true,
        },
      ],
    },
  };
  const secret = {
    ...ask,
    id: "secret",
    input: { questions: [{ ...ask.input.questions[0], isSecret: true }] },
  };
  const answer = {
    answers: [{ questionIndex: 0, optionLabels: [], other: "Desktop" }],
  };
  const blocked = ["tool", "plan", "mode", "other"].map((kind) => ({
    ...choice,
    id: kind,
    kind,
  }));
  const start = adapter.calls.length;
  try {
    adapter.setPending([choice, ask, secret, ...blocked]);
    assert.deepEqual(
      (await adapter.listRoomQuestions("agent")).map((q) => q.id),
      ["pick", "ask"],
    );
    for (const request of blocked)
      assert.equal(
        await adapter.answerRoomQuestion("agent", request.id, {
          actionId: "yes",
        }),
        false,
      );
    assert.equal(
      await adapter.answerRoomQuestion("agent", "secret", answer),
      false,
    );
    assert.equal(
      await adapter.answerRoomQuestion("agent", "ask", {
        ...answer,
        actionId: "yes",
      }),
      false,
    );
    assert.equal(
      await adapter.answerRoomQuestion("agent", "pick", {
        actionId: "yes",
        updatedPermissions: [{}],
      }),
      false,
    );
    assert.equal(
      await adapter.answerRoomQuestion("agent", "ask", answer),
      true,
    );
    adapter.setPending([{ ...choice, kind: "tool" }]);
    assert.equal(
      await adapter.answerRoomQuestion("agent", "pick", { actionId: "yes" }),
      false,
    );
    adapter.setPending([choice, choice]);
    assert.equal(
      await adapter.answerRoomQuestion("agent", "pick", { actionId: "yes" }),
      false,
    );
    assert.deepEqual(
      adapter.calls.slice(start).filter((c) => c.requestId),
      [
        {
          requestId: "ask",
          response: {
            behavior: "allow",
            updatedInput: { ...ask.input, answers: { Target: "Desktop" } },
          },
        },
      ],
    );
  } finally {
    adapter.restorePending();
    await adapter.closePaseoConnections();
  }
});

test("managed shutdown cancels a stalled question connection before it can answer", async () => {
  adapter.dispatchBehavior({ connect: true, close: true });
  try {
    const answering = adapter.answerRoomQuestion("agent", "question", {
      actionId: "yes",
    });
    const rejected = assert.rejects(answering, /message_send_aborted/);
    const isolated = adapter.instances.at(-1);
    await adapter.closePaseoConnections();
    await rejected;
    isolated.releaseConnection();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(isolated.closed, true);
    assert.equal(isolated.permissionCount, 0);
    const count = adapter.instances.length;
    await assert.rejects(
      adapter.answerRoomQuestion(
        "agent",
        "question",
        { actionId: "yes" },
        AbortSignal.abort(),
      ),
      /message_send_aborted/,
    );
    assert.equal(adapter.instances.length, count);
  } finally {
    adapter.dispatchBehavior();
    await adapter.closePaseoConnections();
  }
});
