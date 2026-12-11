import { once } from "node:events";
import WebSocket from "ws";
import {
  createAgentPeer,
  type AgentChannelHandlers,
} from "../shared/agent-peer.js";
export type { AgentChannelHandlers } from "../shared/agent-peer.js";
import { createClientChannel } from "./paseo-e2ee.js";
import { parseAgentInvitation } from "../shared/agent-invitation.js";
export { parseAgentInvitation } from "../shared/agent-invitation.js";
import { MAX_V2_RECORD_BYTES, parseV2OuterRecord } from "./relay/protocol.js";
import { secureTransport, deliverOuterRecord } from "./room-transport.js";

type AgentInvitation = ReturnType<typeof parseAgentInvitation>;

export async function connectAgentChannel(
  invite: AgentInvitation,
  name: string,
  owner: string,
  handlers: AgentChannelHandlers,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const peer = createAgentPeer(
    handlers,
    signal,
    async (receive, lost, signal) => {
      const socket = new WebSocket(
        invite.relay + "/v2/rooms/" + invite.routeId + "/ws",
        {
          maxPayload: MAX_V2_RECORD_BYTES,
          perMessageDeflate: false,
          handshakeTimeout: 10_000,
        },
      );
      const abort = () => socket.close();
      signal.addEventListener("abort", abort, { once: true });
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
        signal.removeEventListener("abort", abort);
        lost();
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
      return createClientChannel(transport, invite.key, {
        onmessage: receive,
        onerror: abort,
      });
    },
  );
  await peer.join(invite, name, owner);
  return { release: peer.release };
}
