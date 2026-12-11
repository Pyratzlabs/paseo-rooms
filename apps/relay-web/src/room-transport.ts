import type { Transport, TransportMessage } from "./paseo-e2ee.js";
import type { RoomSocket } from "./relay-client.js";
import type { V2OuterRecord } from "./relay/protocol.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export function secureTransport(
  socket: Pick<RoomSocket, "bufferedAmount" | "send" | "close">,
): Transport {
  return {
    onmessage: null,
    onclose: null,
    onerror: null,
    send(data) {
      if ((socket.bufferedAmount ?? 0) > 256 * 1024) {
        socket.close(1013, "slow room connection");
        throw new Error("room connection busy");
      }
      const bytes =
        typeof data === "string"
          ? textEncoder.encode(data)
          : new Uint8Array(data);
      const type = typeof data === "string" ? "handshake" : "secure";
      return socket.send(
        JSON.stringify({
          v: 2,
          type,
          data: Buffer.from(bytes).toString("base64url"),
        }),
      );
    },
    close(code, reason) {
      socket.close(code, reason);
    },
  };
}

export function deliverOuterRecord(
  transport: Transport,
  record: V2OuterRecord,
): void {
  const bytes = Buffer.from(record.data, "base64url");
  const data =
    record.type === "handshake"
      ? textDecoder.decode(bytes)
      : bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        );
  transport.onmessage?.({
    data,
    isBinary: record.type === "secure",
  } satisfies TransportMessage);
}
