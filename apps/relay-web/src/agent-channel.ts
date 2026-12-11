import { randomUUID } from "node:crypto";
import { once } from "node:events";
import WebSocket from "ws";
import { isObject, validId } from "../shared/room-attachments.js";
import { MAX_AGENT_TURN } from "../shared/room-agents.js";
import { createClientChannel } from "./paseo-e2ee.js";
import { parseAgentInvitation } from "../shared/agent-invitation.js";
export { parseAgentInvitation } from "../shared/agent-invitation.js";
import { MAX_V2_RECORD_BYTES, parseV2OuterRecord } from "./relay/protocol.js";
import { secureTransport, deliverOuterRecord } from "./room-transport.js";

type ReleaseReceipt = "accepted" | "rejected" | "unconfirmed";
type AgentInvitation = ReturnType<typeof parseAgentInvitation>;
export interface AgentChannelHandlers {
  welcome(room: string, pairingCode: string): void;
  approve(): void;
  question(id: string, text: string, askedBy: string): void;
  cancel(id: string): void;
  disconnect(): void;
}

export async function connectAgentChannel(
  invite: AgentInvitation,
  name: string,
  owner: string,
  handlers: AgentChannelHandlers,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const socket = new WebSocket(
    invite.relay + "/v2/rooms/" + invite.routeId + "/ws",
    {
      maxPayload: MAX_V2_RECORD_BYTES,
      perMessageDeflate: false,
      handshakeTimeout: 10_000,
    },
  );
  const abort = () => socket.terminate();
  signal.addEventListener("abort", abort, { once: true });
  let session = "";
  let agentId = "";
  let allowed = false;
  let received = 0;
  let sent = 0;
  const seen = new Set<string>();
  const receipts = new Map<
    string,
    { settle: (receipt: ReleaseReceipt) => void }
  >();
  const deadline = setTimeout(abort, 20_000);
  const transport = secureTransport({
    get bufferedAmount() {
      return socket.bufferedAmount;
    },
    send(data) {
      socket.send(data);
    },
    close() {
      socket.close();
    },
  });
  socket.on("close", (code, reason) => {
    clearTimeout(deadline);
    signal.removeEventListener("abort", abort);
    for (const pending of receipts.values()) pending.settle("unconfirmed");
    receipts.clear();
    handlers.disconnect();
    transport.onclose?.(code, reason.toString());
  });
  socket.on("error", () => abort());
  socket.on("message", (data, binary) => {
    try {
      const record = binary ? null : parseV2OuterRecord(data.toString());
      if (!record) throw new Error("invalid_frame");
      deliverOuterRecord(transport, record);
    } catch {
      abort();
    }
  });
  await once(socket, "open", {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  const encoder = new TextEncoder();
  const channel = await createClientChannel(transport, invite.key, {
    onmessage(data) {
      try {
        const r: unknown = JSON.parse(
          typeof data === "string"
            ? data
            : new TextDecoder("utf-8", { fatal: true }).decode(data),
        );
        if (
          !isObject(r) ||
          r.v !== 2 ||
          !validId(r.sessionId) ||
          !validId(r.id) ||
          !isObject(r.payload) ||
          r.seq !== received + 1 ||
          seen.has(r.id) ||
          (session && r.sessionId !== session)
        )
          throw new Error();
        received++;
        seen.add(r.id);
        if (seen.size > 512) seen.delete(seen.values().next().value!);
        const p = r.payload;
        if (
          !session &&
          r.kind === "agent_welcome" &&
          validId(p.agentId) &&
          p.status === "pending" &&
          typeof p.roomLabel === "string" &&
          typeof p.pairingCode === "string" &&
          /^\d{6}$/.test(p.pairingCode)
        ) {
          session = r.sessionId;
          agentId = p.agentId;
          clearTimeout(deadline);
          handlers.welcome(p.roomLabel.slice(0, 200), p.pairingCode);
        } else if (
          session &&
          !allowed &&
          r.kind === "agent_approved" &&
          p.agentId === agentId
        ) {
          allowed = true;
          handlers.approve();
        } else if (
          allowed &&
          r.kind === "agent_question" &&
          validId(p.id) &&
          typeof p.text === "string" &&
          p.text.length > 0 &&
          p.text.length <= MAX_AGENT_TURN &&
          typeof p.askedBy === "string" &&
          p.askedBy.length <= 120
        ) {
          handlers.question(p.id, p.text, p.askedBy);
        } else if (allowed && r.kind === "agent_cancel" && validId(p.id)) {
          handlers.cancel(p.id);
        } else if (
          allowed &&
          r.kind === "response" &&
          validId(p.requestId) &&
          typeof p.ok === "boolean"
        ) {
          receipts.get(p.requestId)?.settle(p.ok ? "accepted" : "rejected");
        } else {
          throw new Error();
        }
      } catch {
        abort();
      }
    },
    onerror: abort,
  });
  await channel.send(
    encoder.encode(
      JSON.stringify({
        v: 2,
        kind: "join_agent",
        joinAttemptId: randomUUID(),
        inviteSecret: invite.secret,
        displayName: name,
        ownerName: owner,
      }),
    ).buffer,
  );
  return {
    async release(id: string, text?: string): Promise<ReleaseReceipt> {
      if (!allowed || socket.readyState !== WebSocket.OPEN || receipts.has(id))
        return "rejected";
      const record = {
        v: 2,
        sessionId: session,
        seq: ++sent,
        id: randomUUID(),
        kind: text === undefined ? "agent_decline" : "agent_reply",
        payload: text === undefined ? { id } : { id, text },
      };
      return new Promise<ReleaseReceipt>((resolve) => {
        const settle = (receipt: ReleaseReceipt) => {
          clearTimeout(timer);
          receipts.delete(id);
          resolve(receipt);
        };
        // If a receipt is lost, detach rather than re-send an uncertain release.
        const timer = setTimeout(() => {
          settle("unconfirmed");
          abort();
        }, 15_000);
        receipts.set(id, { settle });
        void channel
          .send(encoder.encode(JSON.stringify(record)).buffer)
          .catch(() => {
            settle("unconfirmed");
            abort();
          });
      });
    },
  };
}
