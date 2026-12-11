import { isObject, validId } from "./room-attachments.js";
import { MAX_AGENT_TURN } from "./room-agents.js";

type ReleaseReceipt = "accepted" | "rejected" | "unconfirmed";
type AgentInvitation = { secret: string; ownerKey?: string };
export interface AgentChannelHandlers {
  welcome(room: string, pairingCode: string): void;
  approve(): void;
  question(id: string, text: string, askedBy: string): void;
  cancel(id: string): void;
  disconnect(): void;
}

type Channel = { send(data: ArrayBuffer): Promise<void> };

export function createAgentPeer(
  handlers: AgentChannelHandlers,
  abort: () => void,
) {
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
  let closed = false;
  let channel: Channel | undefined;
  const encoder = new TextEncoder();
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    for (const pending of receipts.values()) pending.settle("unconfirmed");
    receipts.clear();
    handlers.disconnect();
  }
  function receive(data: string | ArrayBuffer) {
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
  }
  async function join(
    encrypted: Channel,
    invite: AgentInvitation,
    name: string,
    owner: string,
  ) {
    channel = encrypted;
    await channel.send(
      encoder.encode(
        JSON.stringify({
          v: 2,
          kind: "join_agent",
          joinAttemptId: crypto.randomUUID(),
          inviteSecret: invite.secret,
          ...(invite.ownerKey ? { ownerKey: invite.ownerKey } : {}),
          displayName: name,
          ownerName: owner,
        }),
      ).buffer,
    );
  }
  return {
    receive,
    close,
    join,
    async release(id: string, text?: string): Promise<ReleaseReceipt> {
      if (!allowed || closed || !channel || receipts.has(id)) return "rejected";
      const record = {
        v: 2,
        sessionId: session,
        seq: ++sent,
        id: crypto.randomUUID(),
        kind: text === undefined ? "agent_decline" : "agent_reply",
        payload: text === undefined ? { id } : { id, text },
      };
      const activeChannel = channel;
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
        void activeChannel
          .send(encoder.encode(JSON.stringify(record)).buffer)
          .catch(() => {
            settle("unconfirmed");
            abort();
          });
      });
    },
  };
}
