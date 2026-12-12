import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RoomAgents } from "../src/room-agents.js";
import { RoomMembers } from "../src/room-members.js";
import { routeMessage } from "../src/room-routing.js";
import {
  restoreInvitations,
  saveInvitation,
  trackRoomState,
} from "../src/room-store.js";
import { createRoom, deleteRoom } from "../src/rooms.js";
import {
  connectAgentChannel,
  parseAgentInvitation,
} from "../src/agent-channel.js";
import {
  connectSecureRoom,
  type SecureWelcome,
} from "../web/src/secure-room-client.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { resolve, reject, promise };
}

test(
  "the same peer, owner controls, pending turn and released answer survive hard host restarts",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "paseo-host-restart-"));
    const controller = new AbortController();
    let host: ChildProcess;
    const kill = async () => {
      if (!host || host.exitCode !== null || host.signalCode !== null) return;
      const exited = once(host, "exit");
      host.kill("SIGKILL");
      await exited;
    };
    t.after(async () => {
      controller.abort();
      await kill();
      rmSync(dir, { recursive: true, force: true });
    });
    const start = async (port = "0", token = "") => {
      host = fork(
        new URL("fixtures/restart-host.ts", import.meta.url),
        [port, token],
        {
          execArgv: ["--import", "tsx"],
          env: { ...process.env, DATA_DIR: dir },
        },
      );
      const [url] = await once(host, "message");
      return url as string;
    };
    const url = await start();
    const origin = new URLSearchParams(new URL(url).hash.slice(1)).get(
      "relay",
    )!;
    const invite = parseAgentInvitation(url, origin);
    const launch = async () =>
      assert.equal(await start(new URL(origin).port, invite.routeId), url);
    const guest = async (secret?: string, left?: () => void) => {
      const welcome = deferred<SecureWelcome>();
      const client = await connectSecureRoom(
        {
          routeId: invite.routeId,
          inviteSecret: invite.secret,
          hostPublicKey: invite.key,
          relayOrigin: origin,
        },
        "Alex",
        {
          onWelcome: welcome.resolve,
          onEvent(event) {
            if (event.type === "participant_left") left?.();
          },
          onError: welcome.reject,
          onClose: () => welcome.reject(new Error("closed")),
        },
        undefined,
        secret,
      );
      t.after(() => client.close());
      return { client, welcome: await welcome.promise };
    };
    const owner = await guest();
    const { agentKey, id, secret } = owner.welcome.participant!;
    const pairing = deferred<string>();
    const approved = deferred<void>();
    let resumed = deferred<void>();
    const question = deferred<string>();
    const delivered: string[] = [];
    let approvals = 0;
    let pairings = 0;
    const peer = await connectAgentChannel(
      { ...invite, ownerKey: agentKey, secret: agentKey },
      "Treasury",
      "Alex",
      {
        welcome(_, code) {
          pairings++;
          pairing.resolve(code);
        },
        approve() {
          approvals++;
          approved.resolve();
        },
        question(id) {
          delivered.push(id);
          question.resolve(id);
        },
        reconnecting(retrying) {
          if (!retrying) resumed.resolve();
        },
        cancel() {},
        disconnect() {},
      },
      controller.signal,
    );
    const code = await pairing.promise;
    const identity = once(host!, "message");
    host!.send(code);
    const [agentId] = await identity;
    await approved.promise;
    const peopleKey = crypto.randomUUID();
    const agentPostKey = crypto.randomUUID();
    const peopleRoute = {
      mode: "people" as const,
      agentIds: [],
      participantIds: [],
    };
    const agentRoute = {
      mode: "direct" as const,
      agentIds: [agentId],
      participantIds: [],
    };
    const note = await owner.client.sendRoomMessage(
      "Start at noon.",
      peopleRoute,
      peopleKey,
    );
    const thread = await owner.client.sendRoomMessage(
      "How much for launch?",
      agentRoute,
      agentPostKey,
    );
    const turn = await question.promise;
    await kill();
    const filename = join(
      dir,
      "secure-rooms",
      invite.routeId,
      "invitation.json",
    );
    if (process.getuid) assert.equal(statSync(filename).mode & 0o777, 0o600);
    const bytes = readFileSync(filename, "utf8");
    for (const value of [
      agentKey,
      secret,
      id,
      agentId,
      "Treasury",
      "How much for launch?",
    ])
      assert.equal(bytes.includes(value), false);
    await launch();
    await resumed.promise;
    assert.equal(
      await peer.release(turn, "The budget is 2400 euros."),
      "accepted",
    );
    const other = await guest();
    assert.deepEqual(other.welcome.collaboration!.ownedAgents, []);
    await assert.rejects(
      other.client.removeMyAgent(agentId),
      /agent_unavailable/,
    );
    const reconnect = await guest(secret);
    assert.equal(reconnect.welcome.participant!.id, id);
    assert.notEqual(reconnect.welcome.participant!.agentKey, agentKey);
    assert.equal(reconnect.welcome.collaboration!.ownedAgents![0].id, agentId);
    await reconnect.client.pauseMyAgent(agentId, true);
    // Lost acknowledgements must not duplicate a post or wake a now-paused agent.
    assert.equal(
      await reconnect.client.sendRoomMessage(
        "Start at noon.",
        peopleRoute,
        peopleKey,
      ),
      note,
    );
    assert.equal(
      await reconnect.client.sendRoomMessage(
        "How much for launch?",
        agentRoute,
        agentPostKey,
      ),
      thread,
    );
    await assert.rejects(
      reconnect.client.sendRoomMessage(
        "Changed question",
        agentRoute,
        agentPostKey,
      ),
      /submission_changed/,
    );
    resumed = deferred<void>();
    await kill();
    await launch();
    await resumed.promise;
    const back = await guest(secret);
    const roster = back.welcome.collaboration!;
    assert.equal(roster.agents[0].paused, true);
    assert.equal(roster.threads!.length, 2);
    assert.equal(
      roster.threads!.find((t) => t.id === thread)?.answer,
      "The budget is 2400 euros.",
    );
    assert.deepEqual(delivered, [turn]);
    assert.equal(approvals, 1);
    assert.equal(pairings, 1);
    await back.client.leaveRoom();
    await kill();
    await launch();
    const finalGuest = await guest();
    assert.deepEqual(finalGuest.welcome.collaboration!.agents, []);
    await assert.rejects(guest(secret), /closed/);

    await t.test(
      "a failed leave is confirmed only after the owner and agent removal is durable",
      async () => {
        const member = finalGuest.welcome.participant!;
        const admission = deferred<string>();
        const active = deferred<void>();
        const disconnected = deferred<void>();
        await connectAgentChannel(
          { ...invite, ownerKey: member.agentKey, secret: member.agentKey },
          "Launch",
          "Alex",
          {
            welcome(_, code) {
              admission.resolve(code);
            },
            approve: () => active.resolve(),
            disconnect: () => disconnected.resolve(),
            question() {},
            cancel() {},
          },
          controller.signal,
        );
        const pendingId = once(host!, "message");
        host!.send(await admission.promise);
        await pendingId;
        await active.promise;

        // A temporary storage outage after admission. The browser reconnects
        // automatically when its leave receipt is lost.
        const folder = join(dir, "secure-rooms", invite.routeId);
        const unavailable = join(dir, "unavailable");
        let notices = 0;
        const retry = () => guest(member.secret, () => notices++);
        renameSync(folder, unavailable);
        try {
          await assert.rejects(finalGuest.client.leaveRoom());
          await assert.rejects(retry(), /closed/);
          assert.equal(notices, 0);
        } finally {
          renameSync(unavailable, folder);
        }

        // The connector automatically retries after the failed departure.
        // Its authenticated rejection must wait for the recovery write too.
        await disconnected.promise;
        const persisted = readFileSync(filename, "utf8");
        await assert.rejects(retry(), /closed/);
        assert.equal(notices, 1);
        assert.equal(readFileSync(filename, "utf8"), persisted);
        await kill();
        await launch();
        await assert.rejects(retry(), /closed/);
        assert.equal(notices, 2);
        assert.deepEqual((await guest()).welcome.collaboration!.agents, []);
      },
    );
  },
);

test("private submission receipts stay scoped to the author and expire with their threads", async () => {
  const agents = new RoomAgents(() => {});
  const members = new RoomMembers();
  const submissionKey = crypto.randomUUID();
  const send = () =>
    routeMessage(
      agents,
      members.join("Sam", undefined, () => false)!,
      [],
      {
        mode: "people",
        participantIds: [],
        agentIds: [],
        message: "Ready",
        submissionKey,
      },
      () => true,
      async () => assert.fail("unexpected native send"),
      () => {},
    );
  const first = await send();
  const second = await send();
  assert.notEqual(first, second);
  const { submissions } = agents.checkpoint();
  assert.equal(submissions.length, 2);
  assert.equal(JSON.stringify(submissions).includes(submissionKey), false);
  const published = JSON.stringify(agents.snapshot(true));
  for (const [key, { fingerprint }] of submissions) {
    assert.equal(published.includes(key), false);
    assert.equal(published.includes(fingerprint), false);
  }
  for (let i = 0; i < 63; i++)
    agents.post("sam", "Sam", "Ready", [], [], "Ready", false);
  assert.deepEqual(
    agents.checkpoint().submissions.map(([, r]) => r.id),
    [second],
  );
});

test("restarting cannot extend approval expiry, authorize pending agents or restore paused work", () => {
  const initial = new RoomAgents(() => {});
  const noop = () => {};
  const link = {};
  const key = "a".repeat(43);
  initial.register("A", "Finance", "Sam", noop, noop, "sam", { key, link });
  initial.approve("A");
  initial.register("B", "Ops", "Jules", noop, noop, "jules", { key, link });
  initial.ask("A", "Date?", "Host");
  initial.detach("A", link);
  const saved = structuredClone(initial.checkpoint());
  assert.equal(JSON.stringify(saved).includes(key), false);
  const resumed = new RoomAgents(noop);
  resumed.restore(structuredClone(saved), true);
  assert.equal(resumed.canResume("A", key), true);
  assert.equal(resumed.canResume("A", "b".repeat(43)), false);
  assert.equal(resumed.canResume("B", key), false);
  assert.equal(resumed.snapshot().exchanges[0].status, "closed");
  assert.equal(
    resumed.checkpoint().approved[0].deadline,
    saved.approved[0].deadline,
  );
  saved.approved[0].deadline = Date.now() - 10;
  const expired = new RoomAgents(noop);
  expired.restore(saved, false);
  assert.equal(expired.canResume("A", key), false);
  assert.equal(expired.pending, false);
  assert.deepEqual(expired.registrations(), []);
  const members = new RoomMembers();
  const member = members.join("Sam", undefined, () => false)!;
  for (const value of [member.secret, member.agentKey])
    assert.equal(JSON.stringify(members.checkpoint()).includes(value), false);
});

test("recovery keeps prior contributions to a multi-agent discussion and never reopens a stopped turn", () => {
  const noop = () => {};
  const initial = new RoomAgents(noop);
  const keys = ["a".repeat(43), "b".repeat(43)];
  for (const [i, id] of ["Launch", "Budget"].entries()) {
    initial.register(id, id, "Sam", noop, noop, undefined, {
      key: keys[i],
      link: {},
    });
    initial.approve(id);
  }
  const ask = (agents: RoomAgents) =>
    agents.post(
      "sam",
      "Sam",
      "When and how much?",
      [],
      agents.snapshot().agents,
      "When and how much?",
      false,
    );
  const id = ask(initial);
  const [first, second] = initial.snapshot().exchanges;
  assert.ok(initial.reply("Launch", first.id, "Monday morning", false));
  const restored = new RoomAgents(noop);
  restored.restore(structuredClone(initial.checkpoint()), false);
  const done = restored.resume("Launch", keys[0], {}, noop, noop);
  assert.equal(done.pending, undefined);
  assert.equal(done.lastAccepted, first.id);
  const pending = restored.resume("Budget", keys[1], {}, noop, noop);
  assert.equal(pending.pending?.id, second.id);
  assert.ok(restored.reply("Budget", second.id, "4200 euros", false));
  const thread = restored.snapshot(true).threads![0];
  assert.equal(thread.id, id);
  assert.equal(thread.status, "answered");
  assert.match(thread.answer!, /Monday morning/);
  assert.match(thread.answer!, /4200 euros/);
  assert.ok(restored.stop(ask(restored)));
  const next = new RoomAgents(noop);
  next.restore(structuredClone(restored.checkpoint()), false);
  assert.equal(next.pending, false);
  assert.equal(next.snapshot(true).threads![1].status, "closed");
});

test("invalid recovery data never authorizes an agent and leaves the original link usable", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "paseo-recovery-"));
  const room = createRoom("fake", "Planning", { hostName: "Zoé" });
  t.after(() => {
    deleteRoom(room.token);
    rmSync(dir, { recursive: true, force: true });
  });
  const noop = () => {};
  const agents = new RoomAgents(noop);
  agents.register("billing", "Billing", "Lee", noop, noop, undefined, {
    key: "a".repeat(43),
    link: {},
  });
  agents.approve("billing");
  const state = () => ({
    members: new RoomMembers().checkpoint(),
    agents: agents.checkpoint(),
  });
  trackRoomState(room, state);
  saveInvitation(dir, room, true);
  const file = join(dir, "secure-rooms", room.token, "invitation.json");
  const record = JSON.parse(readFileSync(file, "utf8"));
  const bytes = Buffer.from(record.collaborationV1, "base64");
  bytes[12] ^= 0x80;
  record.collaborationV1 = bytes.toString("base64");
  writeFileSync(file, JSON.stringify(record));
  const warn = t.mock.method(console, "error", noop);
  const recovered = restoreInvitations(dir).get(room.token)!;
  assert.equal(recovered.hostPublicKey, room.hostPublicKey);
  assert.equal(recovered.hostName, "Zoé");
  assert.equal(trackRoomState(recovered, state), undefined);
  assert.equal(warn.mock.callCount(), 1);
});

test("failed checkpoints cannot approve a peer or split an owner's departure across writes", () => {
  let failing = true;
  let approvals = 0;
  let writes = 0;
  let closed = 0;
  const agents = new RoomAgents(() => {
    writes++;
    if (failing) throw new Error("room_storage_unavailable");
  });
  const register = (id: string, owner: string) => {
    const link = {};
    agents.register(
      id,
      id,
      owner,
      (kind) => {
        if (kind === "agent_approved") approvals++;
      },
      () => {
        closed++;
      },
      owner,
      { key: id.repeat(43), link },
    );
    return link;
  };
  register("a", "Sam");
  assert.throws(() => agents.approve("a"), /room_storage_unavailable/);
  assert.equal(approvals, 0);
  assert.deepEqual(agents.checkpoint().approved, []);
  failing = false;
  assert.ok(agents.approve("a"));
  register("b", "Sam");
  assert.ok(agents.approve("b"));
  const link = register("c", "Jules");
  assert.ok(agents.approve("c"));
  writes = 0;
  failing = true;
  assert.throws(() => agents.leaveMember("Sam"), /room_storage_unavailable/);
  assert.equal(writes, 1);
  assert.equal(closed, 2);
  assert.deepEqual(
    agents.registrations().map((a) => a.id),
    ["c"],
  );
  assert.doesNotThrow(() => agents.detach("c", link));
  assert.equal(agents.isOffline("c"), true);
});
