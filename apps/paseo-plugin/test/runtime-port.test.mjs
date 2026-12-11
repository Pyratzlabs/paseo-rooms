import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { chmod, mkdtemp, readFile, stat, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "esbuild";
import { WebSocket } from "ws";
import { createRelay } from "../../relay-web/src/relay/relay.ts";
import {
  connectAgentChannel,
  parseAgentInvitation,
} from "../../relay-web/src/agent-channel.ts";
import { connectSecureRoom } from "../../relay-web/web/src/secure-room-client.ts";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../../", import.meta.url));

async function fixture(port, includeRosterTool = false) {
  const previous = { ...process.env };
  const directory = await mkdtemp(path.join(os.tmpdir(), "rooms-port-"));
  for (const name of [
    "PASEO_ROOMS_PORT",
    "PASEO_ROOMS_PUBLIC_URL",
    "PASEO_ROOMS_CLIENT_URL",
    "PUBLIC_BASE_URL",
  ])
    delete process.env[name];
  Object.assign(process.env, {
    DATA_DIR: directory,
    PASEO_ROOMS_RELAY_URL: "",
    PASEO_ROOMS_CLIENT_URL: "https://rooms.example",
    PASEO_ROOMS_PUBLIC_DIR: path.join(root, "apps/relay-web/public"),
  });
  if (port !== undefined) process.env.PASEO_ROOMS_PORT = String(port);
  const built = await build({
    stdin: {
      contents:
        'export * from "./runtime.server.ts"; export { createLegacyRoom } from "../relay-web/src/rooms.js";' +
        (includeRosterTool
          ? 'export { registerRoomNotes } from "./room-notes.server.ts";'
          : ""),
      resolveDir: path.join(root, "apps/paseo-plugin"),
      loader: "ts",
    },
    bundle: true,
    write: false,
    platform: "node",
    format: "cjs",
    packages: "external",
    plugins: [
      {
        name: "daemon-fixture",
        setup(builder) {
          builder.onResolve({ filter: /\/paseo\.js$/ }, () => ({
            path: "paseo",
            namespace: "fixture",
          }));
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            contents:
              'export const isConnected=()=>true;export const ensureConnected=async()=>{};export const closePaseoConnections=async()=>{};export const getAgentHandle=async()=>{throw new Error("unexpected agent consultation")};export const agentInfo=async()=>({title:"Fixture"});export const fetchFullHistory=async()=>[];export const listRoomQuestions=async()=>[];export const answerRoomQuestion=async()=>{};export const sendToAgent=async()=>{};export const subscribeAgent=async()=>()=>{};',
          }));
        },
      },
    ],
  });
  function loadRuntime() {
    const module = { exports: {} };
    new Function("require", "module", "exports", built.outputFiles[0].text)(
      require,
      module,
      module.exports,
    );
    return module.exports;
  }
  let runtime = loadRuntime();
  return {
    directory,
    get runtime() {
      return runtime;
    },
    async coldStart() {
      await runtime.closeManagedRoomServer();
      // Start a new Node process with the bundled plugin and the synthetic daemon.
      // Only the DATA_DIR on disk can carry an invitation between the hosts.
      const child = spawn(
        process.execPath,
        [
          "-e",
          `
        let runtime;
        process.on("message", async ({action, source, now}) => {
          try {
            let value;
            if (action === "activate") {
              require("node:test").mock.timers.enable({apis:["Date"], now});
              const mod = {exports:{}};
              new Function("require", "module", "exports", source)(require, mod, mod.exports);
              runtime = mod.exports;
              runtime.resumeSavedRooms();
            } else if (action === "listener") {
              value = await runtime.ensureManagedRoomServer();
            } else {
              await runtime.closeManagedRoomServer();
            }
            process.send({ok:true, value}, () => {if(action === "stop") process.disconnect()});
          } catch { process.send({ok:false}); }
        });
      `,
        ],
        { cwd: root, stdio: ["ignore", "ignore", "inherit", "ipc"] },
      );
      async function rpc(action, source) {
        const response = once(child, "message");
        child.send({ action, source, now: Date.now() });
        const [result] = await response;
        assert.ok(result.ok, action);
        return result.value;
      }
      try {
        await rpc("activate", built.outputFiles[0].text);
      } catch (error) {
        child.kill();
        throw error;
      }
      return {
        listener: () => rpc("listener"),
        async stop() {
          const exit = once(child, "exit");
          await rpc("stop");
          await exit;
        },
      };
    },
    async close() {
      try {
        await runtime.closeManagedRoomServer();
      } finally {
        for (const name of Object.keys(process.env))
          if (!(name in previous)) delete process.env[name];
        Object.assign(process.env, previous);
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}

async function listener(port = 0, acceptExisting = false) {
  const server = createServer((_, response) =>
    response.end("development server"),
  );
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
  } catch (error) {
    if (!acceptExisting || error.code !== "EADDRINUSE") throw error;
  }
  return server;
}

async function rejectOrigin(baseUrl, token, origin) {
  const socket = new WebSocket(
    `${baseUrl.replace("http", "ws")}/api/rooms/${token}/ws`,
    { origin },
  );
  socket.on("error", () => {});
  const [, response] = await once(socket, "unexpected-response");
  response.resume();
  socket.terminate();
  assert.equal(response.statusCode, 403);
}

for (const port of [undefined, 0]) {
  test(`plugin ${port === undefined ? "default" : "explicit zero"} uses a free port while 3000 is occupied`, async () => {
    const occupied = await listener(3000, true);
    const state = await fixture(port);
    try {
      const server = await state.runtime.ensureManagedRoomServer();
      assert.ok(Number(new URL(server.baseUrl).port) > 0);
      assert.notEqual(new URL(server.baseUrl).port, "3000");
      const health = await fetch(`${server.baseUrl}/healthz`);
      assert.equal(health.status, 200);
      const unauthorized = await fetch(`${server.baseUrl}/api/rooms`);
      assert.equal(unauthorized.status, 401);
      const rooms = await fetch(`${server.baseUrl}/api/rooms`, {
        headers: { authorization: `Bearer ${server.adminToken}` },
      });
      assert.equal(rooms.status, 200);
      const shared = await fetch(`${server.baseUrl}/api/rooms`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${server.adminToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ agentId: "fixture" }),
      });
      assert.equal(shared.status, 201);
      assert.equal(
        new URL((await shared.json()).url).origin,
        "https://rooms.example",
      );
      if (occupied.listening) {
        assert.equal(
          await (await fetch("http://127.0.0.1:3000")).text(),
          "development server",
        );
      }
      await state.runtime.closeManagedRoomServer();
      const restarted = await state.runtime.ensureManagedRoomServer();
      assert.notEqual(new URL(restarted.baseUrl).port, "3000");
      assert.equal((await fetch(`${restarted.baseUrl}/healthz`)).status, 200);
    } finally {
      await state.close();
      if (occupied.listening)
        await new Promise((resolve) => occupied.close(resolve));
    }
  });
}

test("automatic ports accept their actual WebSocket origin and reject other origins", async () => {
  const state = await fixture(0);
  try {
    const server = await state.runtime.ensureManagedRoomServer();
    const room = state.runtime.createLegacyRoom("fixture", "Origin check");
    await rejectOrigin(server.baseUrl, room.token, "https://untrusted.example");
    await rejectOrigin(server.baseUrl, room.token, "http://127.0.0.1:0");
    const socket = new WebSocket(
      `${server.baseUrl.replace("http", "ws")}/api/rooms/${room.token}/ws`,
      { origin: server.baseUrl },
    );
    try {
      await once(socket, "open");
    } finally {
      socket.terminate();
    }
    await state.runtime.closeManagedRoomServer();
    const restarted = await state.runtime.ensureManagedRoomServer();
    if (restarted.baseUrl !== server.baseUrl) {
      await rejectOrigin(restarted.baseUrl, room.token, server.baseUrl);
    }
    const nextSocket = new WebSocket(
      `${restarted.baseUrl.replace("http", "ws")}/api/rooms/${room.token}/ws`,
      { origin: restarted.baseUrl },
    );
    try {
      await once(nextSocket, "open");
    } finally {
      nextSocket.terminate();
    }
  } finally {
    await state.close();
  }
});

test("an explicit fixed port is honored and an occupied override fails", async () => {
  const occupied = await listener();
  const port = occupied.address().port;
  const state = await fixture(port);
  try {
    await assert.rejects(state.runtime.ensureManagedRoomServer(), {
      code: "EADDRINUSE",
    });
    await new Promise((resolve) => occupied.close(resolve));
    const server = await state.runtime.ensureManagedRoomServer();
    assert.equal(Number(new URL(server.baseUrl).port), port);
    assert.equal((await fetch(`${server.baseUrl}/healthz`)).status, 200);
  } finally {
    await state.close();
    if (occupied.listening)
      await new Promise((resolve) => occupied.close(resolve));
  }
});

test("invalid port overrides are rejected", async () => {
  for (const port of ["", -1, 65536, 1.5, "invalid"]) {
    const state = await fixture(port);
    try {
      await assert.rejects(
        state.runtime.ensureManagedRoomServer(),
        /PASEO_ROOMS_PORT/,
      );
    } finally {
      await state.close();
    }
  }
});

test(
  "a guest can use the original encrypted invitation a week later after an offline host restarts; revocation survives the next startup",
  { timeout: 20000 },
  async (t) => {
    const state = await fixture("0");
    let cold;
    const relay = await createRelay({ port: 0, authMode: "open", log() {} });
    const relayOrigin = "ws://127.0.0.1:" + relay.port;
    const createdAt = new Date("2026-04-02T12:00:00Z");
    t.mock.timers.enable({ apis: ["Date"], now: createdAt });
    try {
      const host = await state.runtime.ensureManagedRoomServer();
      const adminHeaders = {
        authorization: "Bearer " + host.adminToken,
        "content-type": "application/json",
      };
      const creation = await fetch(host.baseUrl + "/api/rooms", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          agentId: "fixture",
          label: "Quarterly planning",
          relayOrigin,
        }),
      });
      assert.equal(creation.status, 201);
      const { url, token } = await creation.json();
      const fragment = new URLSearchParams(new URL(url).hash.slice(1));
      const invite = {
        routeId: token,
        inviteSecret: fragment.get("i"),
        hostPublicKey: fragment.get("hp"),
        relayOrigin: fragment.get("relay"),
      };
      const filename = path.join(
        state.directory,
        "secure-rooms",
        token,
        "invitation.json",
      );
      if (process.getuid)
        assert.equal((await stat(filename)).mode & 0o777, 0o600);
      const originalRequest = relay.server.listeners("request");
      const firstOfflineDiscovery = Promise.withResolvers();
      let offline = true;
      relay.server.removeAllListeners("request");
      relay.server.on("request", (req, res) => {
        if (offline && req.url === "/.well-known/paseo-rooms") {
          firstOfflineDiscovery.resolve();
          res.writeHead(503);
          res.end();
          return;
        }
        for (const listener of originalRequest)
          listener.call(relay.server, req, res);
      });
      t.mock.timers.setTime(+createdAt + 8 * 86400000);
      cold = await state.coldStart();
      // The automatic startup first encounters an unavailable relay, then retries discovery.
      await firstOfflineDiscovery.promise;
      offline = false;
      let session, welcome;
      const deadline = performance.now() + 7000;
      while (!session && performance.now() < deadline) {
        try {
          session = await connectSecureRoom(
            invite,
            "Returning guest",
            {
              onWelcome(value) {
                welcome = value;
              },
              onEvent() {},
              onError() {},
              onClose() {},
            },
            AbortSignal.timeout(2000),
          );
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      assert.ok(
        session,
        "plugin activation must restore the route without opening the Share panel",
      );
      while (!welcome && performance.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(welcome?.room.label, "Quarterly planning");
      assert.equal(welcome.room.createdAt, createdAt.toISOString());
      session.close();
      assert.equal(
        JSON.parse(await readFile(filename, "utf8")).seenJoinAttemptIds.length,
        1,
      );
      const restored = await cold.listener();
      const list = await (
        await fetch(restored.baseUrl + "/api/rooms", { headers: adminHeaders })
      ).json();
      assert.equal(list.rooms[0].url, url);
      // If the host cannot delete the invitation on disk, do not report
      // revocation success or remove it from the in-process list.
      if (process.getuid && process.getuid() !== 0) {
        const store = path.dirname(path.dirname(filename));
        await chmod(store, 0o500);
        try {
          const failed = await fetch(restored.baseUrl + "/api/rooms/" + token, {
            method: "DELETE",
            headers: adminHeaders,
          });
          assert.equal(failed.status, 500);
          const stillActive = await (
            await fetch(restored.baseUrl + "/api/rooms", {
              headers: adminHeaders,
            })
          ).json();
          assert.equal(stillActive.rooms[0].url, url);
        } finally {
          await chmod(store, 0o700);
        }
      }
      assert.ok(
        (
          await fetch(restored.baseUrl + "/api/rooms/" + token, {
            method: "DELETE",
            headers: adminHeaders,
          })
        ).ok,
      );
      await cold.stop();
      cold = await state.coldStart();
      const reopened = await cold.listener();
      assert.deepEqual(
        (
          await (
            await fetch(reopened.baseUrl + "/api/rooms", {
              headers: adminHeaders,
            })
          ).json()
        ).rooms,
        [],
      );
      await assert.rejects(stat(filename), { code: "ENOENT" });
      await assert.rejects(
        connectSecureRoom(
          invite,
          "Returning guest",
          { onWelcome() {}, onEvent() {}, onError() {}, onClose() {} },
          AbortSignal.timeout(2000),
        ),
      );
    } finally {
      if (cold) await cold.stop();
      await state.close();
      await relay.close();
    }
  },
);

test(
  "the plugin roster tool sees only addressable names admitted to its caller's running room server",
  { timeout: 5000 },
  async () => {
    const state = await fixture(0, true),
      controller = new AbortController();
    try {
      let hook;
      state.runtime.registerRoomNotes({
        addHook(_name, fn) {
          hook = fn;
        },
      });
      const { tools } = await hook({
        request: { purpose: "interactive", tools: [] },
      });
      const roster = tools.find((t) => t.name === "list_room_agents");
      assert.ok(roster);
      assert.equal(
        roster.input.safeParse({ agentId: "another-session" }).success,
        false,
      );
      const list = async (id) =>
        JSON.parse(
          (
            await roster.execute(
              {},
              { agent: { id }, signal: controller.signal },
            )
          ).text,
        );
      assert.deepEqual(await list("fixture"), { agents: [] });
      const server = await state.runtime.ensureManagedRoomServer();
      const headers = {
        authorization: "Bearer " + server.adminToken,
        "content-type": "application/json",
      };
      const creation = await fetch(server.baseUrl + "/api/rooms", {
        headers,
        method: "POST",
        body: JSON.stringify({ agentId: "fixture" }),
      });
      assert.equal(creation.status, 201);
      const { url } = await creation.json();
      const invitation = parseAgentInvitation(url, server.baseUrl);
      const base =
        server.baseUrl + "/api/rooms/" + invitation.routeId + "/agents";
      let welcomed, approved;
      const pending = new Promise((resolve) => {
        welcomed = resolve;
      });
      const ready = new Promise((resolve) => {
        approved = resolve;
      });
      await connectAgentChannel(
        invitation,
        "Credit policy",
        "Private owner",
        {
          welcome: welcomed,
          approve: approved,
          question() {},
          cancel() {},
          disconnect() {},
        },
        controller.signal,
      );
      await pending;
      assert.deepEqual(await list("fixture"), { agents: [] });
      const { agents } = await (await fetch(base, { headers })).json();
      assert.equal(
        (
          await fetch(base + "/" + agents[0].id + "/approve", {
            method: "POST",
            headers,
          })
        ).status,
        200,
      );
      await ready;
      assert.deepEqual(await list("fixture"), { agents: ["Credit policy"] });
      assert.deepEqual(await list("another-session"), { agents: [] });
      assert.equal(
        (
          await fetch(base + "/" + agents[0].id + "/ask", {
            method: "POST",
            headers,
            body: JSON.stringify({ text: "Pricing?" }),
          })
        ).status,
        200,
      );
      assert.deepEqual(await list("fixture"), { agents: [] });
    } finally {
      controller.abort();
      await state.close();
    }
  },
);
