import { isObject, validId } from "./room-attachments.js";
import {
  type AgentActivity,
  MAX_AGENT_TURN,
  validParticipantSecret,
} from "./room-agents.js";
import { ROOM_REVOKED } from "./room-protocol.js";
import { GuestRecap, validGuestQuotes } from "./guest-recap.js";

type ReleaseReceipt = "accepted" | "rejected" | "unconfirmed";
type AgentInvitation = { secret: string; ownerKey?: string };
export type ReportActivity = (
  questionId: string,
  status: AgentActivity,
) => void;
export interface AgentChannelHandlers {
  welcome(room: string, pairingCode: string, agentId?: string): void;
  approve(): void;
  question(
    id: string,
    text: string,
    askedBy: string,
    peers?: string[],
    context?: string,
  ): void;
  cancel(id: string): void;
  enableActivity?(report: ReportActivity): void;
  reconnecting?(value: boolean): void;
  /** The owner chose the destination on this device before connecting. */
  saveContext?(
    text: string,
    final?: boolean,
    onDelivered?: () => void,
  ): Promise<void>;
  disconnect(): void;
}

type Channel = { send(data: ArrayBuffer): Promise<void> };
type OpenChannel = (
  receive: (data: string | ArrayBuffer) => void,
  lost: () => void,
  signal: AbortSignal,
) => Promise<Channel>;

const encode = (record: unknown) =>
  new TextEncoder().encode(JSON.stringify(record)).buffer;

const MAX_RETRY_AGE = 7 * 24 * 60 * 60_000;
const writerBusy = (error: unknown) =>
  error instanceof Error && error.message === "context_writer_busy";

/**
 * A connector owns one session in memory. Transports are disposable. Neither
 * the invitation (which may already have been consumed) nor a user's identity
 * is used to resume an agent. The host grants a separate, revocable secret.
 */
export function createAgentPeer(
  handlers: AgentChannelHandlers,
  signal: AbortSignal,
  open: OpenChannel,
) {
  let ticket: { id: string; key: string } | undefined;
  let approved = false;
  // Keep the last received context across retries on this same binding.
  let recap: GuestRecap | undefined;
  let stopped = false;
  let activeQuestion: string | undefined;
  let outgoing:
    { id: string; text?: string; resolve(r: ReleaseReceipt): void } | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retrySince = 0;
  let delay = 500;
  let current: { stop(): void; sendReply(): void } | undefined;

  function settle(result: ReleaseReceipt) {
    if (!outgoing) return;
    if (activeQuestion === outgoing.id) activeQuestion = undefined;
    outgoing.resolve(result);
    outgoing = undefined;
  }

  function finish() {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener("abort", finish);
    clearTimeout(retry);
    settle("unconfirmed");
    current?.stop();
    ticket = undefined;
    handlers.disconnect();
  }
  signal.addEventListener("abort", finish, { once: true });

  async function join(invite: AgentInvitation, name: string, owner: string) {
    signal.throwIfAborted();
    if (stopped) return;
    const controller = new AbortController();
    const resuming = ticket;
    let channel: Channel | undefined;
    let session = "";
    let agentId = "";
    let returnContext = false;
    let saving = false;
    let received = 0;
    let sent = 0;
    const seen = new Set<string>();
    const deadline = setTimeout(lost, 20_000);
    let ping: ReturnType<typeof setTimeout> | undefined;
    let receipt: ReturnType<typeof setTimeout> | undefined;

    function clear() {
      clearTimeout(deadline);
      clearTimeout(receipt);
      clearTimeout(ping);
      current = undefined;
    }

    function lost() {
      if (controller.signal.aborted || stopped) return;
      clear();
      controller.abort();
      if (!ticket || (retrySince && Date.now() - retrySince > MAX_RETRY_AGE))
        return finish();
      if (!retrySince) {
        retrySince = Date.now();
        handlers.reconnecting?.(true);
      }
      retry = setTimeout(
        () => {
          void join(invite, name, owner).catch(finish);
        },
        delay + (Math.random() * delay) / 4,
      );
      delay = Math.min(delay * 2, 30_000);
    }

    function send(kind: string, payload: unknown) {
      return channel!.send(
        encode({
          v: 2,
          sessionId: session,
          seq: ++sent,
          id: crypto.randomUUID(),
          kind,
          payload,
        }),
      );
    }

    function keepAlive() {
      clearTimeout(ping);
      ping = setTimeout(() => {
        ping = setTimeout(lost, 45_000);
        void send("agent_ping", {}).catch(lost);
      }, 60_000);
    }

    function sendReply() {
      if (!outgoing || !session || !approved || receipt) return;
      const { id, text } = outgoing;
      receipt = setTimeout(lost, 15_000);
      void send(text === undefined ? "agent_decline" : "agent_reply", {
        id,
        text,
      }).catch(lost);
    }

    current = {
      sendReply,
      stop() {
        clear();
        // Intentional disconnect revokes immediately, unlike a socket loss.
        if (session && ticket) {
          const close = setTimeout(() => controller.abort(), 1_000);
          void send("agent_disconnect", {})
            .catch(() => {})
            .finally(() => {
              clearTimeout(close);
              controller.abort();
            });
        } else controller.abort();
      },
    };

    function receive(data: string | ArrayBuffer) {
      if (stopped || controller.signal.aborted) return;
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
        if (!session) {
          if (resuming && r.kind === "agent_revoked") return finish();
          if (
            r.kind !== "agent_welcome" ||
            !validId(p.agentId) ||
            typeof p.roomLabel !== "string" ||
            typeof p.pairingCode !== "string" ||
            !/^\d{6}$/.test(p.pairingCode) ||
            (p.resumeKey !== undefined &&
              !validParticipantSecret(p.resumeKey)) ||
            (p.pendingId !== undefined && !validId(p.pendingId)) ||
            (p.lastAccepted !== undefined && !validId(p.lastAccepted)) ||
            (resuming &&
              (resuming.id !== p.agentId || resuming.key !== p.resumeKey)) ||
            (p.status !== "pending" &&
              !(resuming && p.status === "approved")) ||
            (approved && p.status !== "approved")
          )
            throw new Error();
          session = r.sessionId;
          agentId = p.agentId;
          if (handlers.saveContext && p.returnContext === true) {
            returnContext = true;
            recap ??= new GuestRecap(
              p.roomLabel.slice(0, 200),
              handlers.saveContext,
            );
          }
          clearTimeout(deadline);
          // Both ends must opt in on this transport. Older hosts disconnect
          // on unknown messages, and a previous socket must never report.
          if (p.agentActivity === true) {
            handlers.enableActivity?.((questionId, status) => {
              if (
                stopped ||
                controller.signal.aborted ||
                !approved ||
                outgoing ||
                activeQuestion !== questionId
              )
                return;
              void send("agent_activity", { questionId, status }).catch(lost);
            });
          }
          if (p.resumeKey) {
            ticket = { id: agentId, key: p.resumeKey };
            keepAlive();
          }
          if (!resuming) {
            handlers.welcome(p.roomLabel.slice(0, 200), p.pairingCode, agentId);
            return;
          }
          retrySince = 0;
          delay = 500;
          if (!approved && p.status === "approved") {
            approved = true;
            handlers.approve();
          }
          // Never resend an uncertain release blindly. A resumed host proves
          // either acceptance or that the exact original turn is still open.
          if (outgoing && outgoing.id === p.lastAccepted) settle("accepted");
          else if (outgoing && outgoing.id !== p.pendingId) {
            if (activeQuestion === outgoing.id) handlers.cancel(activeQuestion);
            settle("rejected");
          }
          if (activeQuestion && activeQuestion !== p.pendingId) {
            handlers.cancel(activeQuestion);
            activeQuestion = undefined;
          }
          if (outgoing && outgoing.id === p.pendingId) sendReply();
          handlers.reconnecting?.(false);
        } else if (r.kind === ROOM_REVOKED) {
          ticket = undefined;
          // A genuine terminal record is different from network loss,
          // withdrawal of an individual agent or an owner's deliberate exit.
          if (approved && recap && returnContext) {
            clear();
            controller.abort();
            void recap
              .deliver(true)
              .catch((error: unknown) => {
                if (writerBusy(error)) return;
                console.error(
                  "Paseo Rooms could not save the final recap to the original chat.",
                );
              })
              .finally(finish);
          } else finish();
        } else if (
          approved &&
          returnContext &&
          recap &&
          r.kind === "agent_context" &&
          validGuestQuotes(p.quotes)
        ) {
          recap.add(p.quotes);
        } else if (
          approved &&
          returnContext &&
          recap &&
          r.kind === "agent_save_context" &&
          validId(p.requestId)
        ) {
          const requestId = p.requestId;
          // A delayed receipt belongs to this approved transport, even if a
          // newer connection has since resumed the same local agent.
          const report = (ok: boolean, busy = false) => {
            if (!approved || stopped || controller.signal.aborted) return;
            void send("agent_context_result", {
              requestId,
              ok,
              ...(busy && { code: "context_writer_busy" }),
            }).catch(lost);
          };
          if (saving) {
            report(false);
            return;
          }
          saving = true;
          void recap
            .deliver(false, () => report(true))
            .then(
              () => {
                saving = false;
                report(true);
              },
              // Never send provider errors or local session details to the host.
              (error: unknown) => {
                saving = false;
                report(false, writerBusy(error));
              },
            );
        } else if (ticket && r.kind === "agent_pong") {
          keepAlive();
        } else if (
          !approved &&
          r.kind === "agent_approved" &&
          p.agentId === agentId
        ) {
          approved = true;
          handlers.approve();
        } else if (
          approved &&
          r.kind === "agent_question" &&
          validId(p.id) &&
          typeof p.text === "string" &&
          p.text.length > 0 &&
          p.text.length <= MAX_AGENT_TURN &&
          typeof p.askedBy === "string" &&
          p.askedBy.length <= 120 &&
          (p.context === undefined ||
            (typeof p.context === "string" && p.context.length <= 8000)) &&
          (p.peers === undefined ||
            (Array.isArray(p.peers) &&
              p.peers.length <= 4 &&
              p.peers.every(
                (name) =>
                  typeof name === "string" && name.trim() && name.length <= 40,
              )))
        ) {
          if (activeQuestion === p.id) return;
          if (activeQuestion) throw new Error();
          activeQuestion = p.id;
          handlers.question(p.id, p.text, p.askedBy, p.peers, p.context);
        } else if (approved && r.kind === "agent_cancel" && validId(p.id)) {
          if (activeQuestion === p.id) {
            activeQuestion = undefined;
            handlers.cancel(p.id);
          }
        } else if (
          approved &&
          r.kind === "response" &&
          validId(p.requestId) &&
          typeof p.ok === "boolean"
        ) {
          if (outgoing?.id === p.requestId) {
            clearTimeout(receipt);
            receipt = undefined;
            settle(p.ok ? "accepted" : "rejected");
          }
        } else throw new Error();
      } catch {
        finish();
      }
    }

    try {
      channel = await open(receive, lost, controller.signal);
      controller.signal.throwIfAborted();
      await channel.send(
        encode({
          v: 2,
          kind: "join_agent",
          joinAttemptId: crypto.randomUUID(),
          inviteSecret: resuming?.key ?? invite.secret,
          ...(resuming
            ? { resumeAgent: resuming.id }
            : invite.ownerKey
              ? { ownerKey: invite.ownerKey }
              : {}),
          capabilities: {
            agentResume: true,
            conversation: true,
            ...(handlers.saveContext && { returnContext: true }),
            ...(handlers.enableActivity && { agentActivity: true }),
          },
          displayName: name,
          ownerName: owner,
        }),
      );
    } catch (error) {
      lost();
      if (!resuming) throw error;
    }
  }

  return {
    join,
    async release(id: string, text?: string): Promise<ReleaseReceipt> {
      if (!approved || stopped || outgoing || activeQuestion !== id)
        return "rejected";
      return new Promise<ReleaseReceipt>((resolve) => {
        outgoing = { id, text, resolve };
        current?.sendReply();
      });
    },
  };
}
