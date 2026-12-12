import { WebSocket } from "ws";
import { HANDOFF_TTL } from "./connector-handoff.js";
import { MAX_V2_RECORD_BYTES } from "./protocol.js";
import type { RelayLimits } from "./relay.js";

interface Peer {
  ws: WebSocket;
  expires: number;
  missedPongs: number;
  ticket?: string;
  role?: string;
  partner?: Peer;
}

// A reconnectable, two-party transport. The ticket is a digest, never the
// pairing secret. Peers authenticate each other inside their encrypted link.
// No session lists, control payloads or tickets are persisted or logged.
export function ownerRelay(
  limits: RelayLimits,
  acceptTraffic: (
    ws: WebSocket,
    bytes: number,
    origin?: WebSocket,
    forwarded?: boolean,
  ) => boolean,
  acceptGlobalTraffic: (bytes: number) => boolean,
) {
  const peers = new Set<Peer>();
  const tickets = new Map<string, Peer>();

  function drop(peer: Peer) {
    if (!peers.delete(peer)) return;
    if (peer.ticket) tickets.delete(peer.ticket);
    if (peer.partner) {
      peers.delete(peer.partner);
      peer.partner.ws.terminate();
    }
    peer.ws.terminate();
  }

  function send(peer: Peer, data: Buffer | "paired") {
    const { ws } = peer;
    if (
      ws.readyState !== WebSocket.OPEN ||
      ws.bufferedAmount + data.length > limits.maxBufferedBytes ||
      !acceptTraffic(ws, data.length, peer.partner?.ws, true)
    )
      return drop(peer);
    ws.send(data);
  }

  function connect(ws: WebSocket, fromBrowser: boolean) {
    const peer: Peer = {
      ws,
      expires: Date.now() + Math.min(10_000, limits.browserIdleMs),
      missedPongs: 0,
    };
    peers.add(peer);
    ws.on("close", () => drop(peer));
    ws.on("error", () => drop(peer));
    ws.on("pong", () => {
      peer.missedPongs = 0;
    });
    ws.on("message", (data, binary) => {
      const now = Date.now();
      if (
        !peers.has(peer) ||
        peer.expires <= now ||
        !Buffer.isBuffer(data) ||
        !data.length ||
        data.length > MAX_V2_RECORD_BYTES ||
        !acceptTraffic(ws, data.length) ||
        !acceptGlobalTraffic(data.length)
      )
        return drop(peer);
      if (!peer.ticket) {
        if (binary || data.length > 53) return drop(peer);
        const hello = /^(browser|connector)\.([\w-]{43})$/.exec(
          data.toString(),
        );
        if (!hello || (fromBrowser && hello[1] !== "browser"))
          return drop(peer);
        const [, role, ticket] = hello;
        const first = tickets.get(ticket);
        if (!first) {
          if (tickets.size >= limits.maxRoutes) return drop(peer);
          peer.role = role;
          peer.ticket = ticket;
          peer.expires = now + Math.min(HANDOFF_TTL, limits.browserIdleMs);
          tickets.set(ticket, peer);
          return;
        }
        // Reject duplicates before putting them in the pair. Otherwise
        // dropping the duplicate could tear down a legitimate connection.
        if (
          first.partner ||
          first.role === role ||
          first.expires <= now ||
          first.ws.readyState !== WebSocket.OPEN
        )
          return drop(peer);
        peer.ticket = ticket;
        peer.partner = first;
        first.partner = peer;
        peer.expires = first.expires = now + limits.browserIdleMs;
        send(first, "paired");
        if (peers.has(peer)) send(peer, "paired");
        return;
      }
      if (!binary || !peer.partner) return drop(peer);
      peer.expires = peer.partner.expires = now + limits.browserIdleMs;
      send(peer.partner, data);
    });
  }

  return {
    connect,
    expire(now: number) {
      for (const peer of peers) if (now >= peer.expires) drop(peer);
    },
    heartbeat(maxMissed: number) {
      for (const peer of peers) {
        if (
          peer.ws.readyState !== WebSocket.OPEN ||
          peer.missedPongs >= maxMissed ||
          peer.ws.bufferedAmount + 2 > limits.maxBufferedBytes
        )
          drop(peer);
        else {
          peer.missedPongs++;
          peer.ws.ping();
        }
      }
    },
    close() {
      for (const peer of peers) drop(peer);
    },
  };
}
