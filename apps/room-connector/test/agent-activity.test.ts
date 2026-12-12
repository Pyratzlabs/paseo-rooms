import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import {
  createAgentPeer,
  type ReportActivity,
} from "../../relay-web/shared/agent-peer.js";

test("activity is negotiated on every encrypted channel and only covers a pending question", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const controller = new AbortController();
  t.after(() => controller.abort());
  const sent: {
    kind: string;
    payload?: unknown;
    capabilities?: { agentActivity?: boolean };
  }[] = [];
  let transmit!: (kind: string, payload: Record<string, unknown>) => void;
  let drop!: () => void;
  let report: ReportActivity | undefined;
  const peer = createAgentPeer(
    {
      welcome() {},
      approve() {},
      question() {},
      cancel() {},
      disconnect() {},
      enableActivity(cb) {
        report = cb;
      },
    },
    controller.signal,
    async (receive, lost) => {
      let seq = 0;
      const sessionId = crypto.randomUUID();
      drop = lost;
      transmit = (kind, payload) =>
        receive(
          JSON.stringify({
            v: 2,
            id: crypto.randomUUID(),
            sessionId,
            seq: ++seq,
            kind,
            payload,
          }),
        );
      return {
        async send(data) {
          sent.push(JSON.parse(new TextDecoder().decode(data)));
        },
      };
    },
  );
  await peer.join({ secret: "a".repeat(43) }, "Storage", "Sam");
  assert.equal(sent[0].capabilities?.agentActivity, true);
  const agentId = crypto.randomUUID(),
    id = crypto.randomUUID();
  const welcome = {
    agentId,
    roomLabel: "Review",
    pairingCode: "123456",
    resumeKey: "b".repeat(43),
  };
  transmit("agent_welcome", { ...welcome, status: "pending" });
  transmit("agent_approved", { agentId });
  transmit("agent_question", {
    id,
    text: "Which tests failed?",
    askedBy: "Guest",
  });
  assert.equal(report, undefined);
  async function reconnect(agentActivity?: boolean) {
    drop();
    t.mock.timers.tick(1000);
    await setImmediate();
    assert.equal(sent.at(-1)?.kind, "join_agent");
    transmit("agent_welcome", {
      ...welcome,
      status: "approved",
      pendingId: id,
      agentActivity,
    });
  }
  await reconnect(true);
  const active = report as ReportActivity | undefined;
  assert.ok(active);
  active(crypto.randomUUID(), "draft");
  active(id, "working");
  assert.deepEqual(sent.at(-1)?.payload, { questionId: id, status: "working" });
  await reconnect();
  active(id, "review");
  await reconnect(true);
  transmit("agent_cancel", { id });
  (report as ReportActivity | undefined)?.(id, "failed");
  assert.deepEqual(
    sent.map((row) => row.kind),
    ["join_agent", "join_agent", "agent_activity", "join_agent", "join_agent"],
  );
});
