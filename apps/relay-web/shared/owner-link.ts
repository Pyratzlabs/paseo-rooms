import {
  HANDOFF_ORIGIN,
  launchKey,
  secret as ownerSecret,
  ticket,
} from "../src/relay/connector-handoff.js";

// A separate, per-connector channel. Never use a room invitation, agent ID,
// or the short-lived clipboard code as the key. Only the digest is routed.
const endpoint =
  HANDOFF_ORIGIN.replace(/^https:/, "wss:") + "/api/agent-control";
const encoder = new TextEncoder();
const maxBytes = 90 * 1024;
type Role = "browser" | "connector";
export type OwnerSend = (value: unknown) => void;

export function ownerLink(
  key: string,
  role: Role,
  handlers: {
    ready(send: OwnerSend): void;
    receive(value: unknown): void;
    offline(): void;
    expired(): void;
  },
  open = () => new WebSocket(endpoint),
) {
  const credential = Promise.all([ticket(key), ownerSecret(key)]);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: WebSocket | undefined;
  let delay = 400;
  let until = Date.now() + 40_000;

  async function connect() {
    const [address, secret] = await credential;
    if (stopped) return;
    if (until && Date.now() > until) return handlers.expired();
    const ws = (active = open());
    ws.binaryType = "arraybuffer";
    const local = launchKey();
    let remote = "";
    let paired = false;
    let sent = 0,
      received = 0;
    let last = Date.now();
    let incoming = Promise.resolve(),
      outgoing = Promise.resolve();
    const current = () => !stopped && active === ws && ws.readyState === 1;
    const abort = () => ws.close();
    const watchdog = setInterval(() => {
      if (received && current()) send(null);
      if (Date.now() - last > (remote ? 90_000 : 16_000)) abort();
    }, 15000);
    // Each connection has two fresh challenges. Authenticate both, the
    // direction, and strict sequence numbers to reject replay and reflection.
    const aad = (from: string, to: string, ordinal: number) =>
      encoder.encode("rooms-owner-v1/" + from + "/" + to + "/" + ordinal);
    function send(value: unknown) {
      if (!current() || !remote) return;
      outgoing = outgoing
        .then(async () => {
          if (!current()) return;
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const payload = encoder.encode(JSON.stringify(value));
          if (
            payload.byteLength + 28 > maxBytes ||
            ws.bufferedAmount > 2 * maxBytes
          )
            return abort();
          const cipher = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv, additionalData: aad(local, remote, sent++) },
            secret,
            payload,
          );
          const frame = new Uint8Array(12 + cipher.byteLength);
          frame.set(iv);
          frame.set(new Uint8Array(cipher), 12);
          if (current()) ws.send(frame);
        })
        .catch(abort);
    }
    ws.onopen = () => ws.send(role + "." + address);
    ws.onerror = abort;
    ws.onmessage = ({ data }) => {
      incoming = incoming
        .then(async () => {
          if (!current()) return;
          if (!paired) {
            if (data !== "paired") return abort();
            paired = true;
            ws.send(encoder.encode(local));
            return;
          }
          if (!(data instanceof ArrayBuffer) || data.byteLength > maxBytes)
            return abort();
          if (!remote) {
            remote = new TextDecoder().decode(data);
            if (!/^[\w-]{43}$/.test(remote) || remote === local) return abort();
            send({ from: role });
            return;
          }
          if (data.byteLength < 28) return abort();
          const bytes = await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: data.slice(0, 12),
              additionalData: aad(remote, local, received++),
            },
            secret,
            data.slice(12),
          );
          if (!current()) return;
          last = Date.now();
          const value = JSON.parse(new TextDecoder().decode(bytes));
          if (received === 1) {
            if (value?.from !== (role === "browser" ? "connector" : "browser"))
              return abort();
            if (until && Date.now() > until) return abort();
            until = 0;
            delay = 400;
            handlers.ready(send);
          } else if (value !== null) handlers.receive(value);
        })
        .catch(abort);
    };
    ws.onclose = () => {
      clearInterval(watchdog);
      if (stopped) return;
      handlers.offline();
      if (!until) until = Date.now() + 120_000;
      timer = setTimeout(start, delay);
      delay = Math.min(5000, delay * 2);
    };
  }
  function start() {
    void connect().catch(() => {
      if (!stopped) handlers.expired();
    });
  }
  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    active?.close();
  };
}
