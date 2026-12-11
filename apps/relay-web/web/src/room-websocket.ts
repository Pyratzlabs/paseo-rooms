import { relayWebSocketUrl } from "./relay-origin.js";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

export async function openRoomSocket(
  routeId: string,
  relayOrigin?: string,
  signal?: AbortSignal,
): Promise<WebSocket> {
  signal?.throwIfAborted();
  const ws = new WebSocket(
    relayOrigin
      ? `${relayOrigin}/v2/rooms/${encodeURIComponent(routeId)}/ws`
      : relayWebSocketUrl(`/v2/rooms/${encodeURIComponent(routeId)}/ws`),
  );
  return new Promise((resolve, reject) => {
    const abort = () => ws.close();
    signal?.addEventListener("abort", abort, { once: true });
    ws.addEventListener(
      "close",
      () => {
        signal?.removeEventListener("abort", abort);
        reject(new Error("secure room socket closed"));
      },
      { once: true },
    );
    ws.addEventListener("open", () => resolve(ws), { once: true });
    ws.addEventListener(
      "error",
      () => reject(new Error("secure room socket failed")),
      { once: true },
    );
  });
}

export function roomWebSocketTransport(
  ws: WebSocket,
  handlers: {
    onError(error: Error): void;
    onClose(): void;
    onClosing?(): void;
  },
) {
  const transport = {
    onmessage: null as
      | ((message: { data: string | ArrayBuffer; isBinary: boolean }) => void)
      | null,
    onclose: null as ((code: number, reason: string) => void) | null,
    onerror: null as ((error: Error) => void) | null,
    send(data: string | ArrayBuffer) {
      if (ws.bufferedAmount > 256 * 1024) throw new Error("connection_busy");
      const bytes =
        typeof data === "string"
          ? textEncoder.encode(data)
          : new Uint8Array(data);
      ws.send(
        JSON.stringify({
          v: 2,
          type: typeof data === "string" ? "handshake" : "secure",
          data: toBase64Url(bytes),
        }),
      );
    },
    close() {
      // The SDK may supply codes that only a server can send. The browser
      // must still close the transport so the room can reconnect.
      ws.close();
    },
  };

  ws.addEventListener("message", (message) => {
    try {
      if (typeof message.data !== "string")
        throw new Error("binary outer frame");
      const outer = JSON.parse(message.data) as {
        v?: unknown;
        type?: unknown;
        data?: unknown;
      };
      if (
        outer.v !== 2 ||
        (outer.type !== "handshake" && outer.type !== "secure") ||
        typeof outer.data !== "string"
      )
        throw new Error("invalid outer frame");
      const raw = fromBase64Url(outer.data);
      transport.onmessage?.({
        data:
          outer.type === "handshake"
            ? textDecoder.decode(raw)
            : toArrayBuffer(raw),
        isBinary: outer.type === "secure",
      });
    } catch (error) {
      handlers.onError(
        error instanceof Error ? error : new Error(String(error)),
      );
      ws.close();
    }
  });
  ws.addEventListener("close", ({ code, reason }) => {
    handlers.onClosing?.();
    transport.onclose?.(code, reason);
    handlers.onClose();
  });
  ws.addEventListener("error", () => {
    transport.onerror?.(new Error("secure room socket error"));
  });

  return transport;
}
