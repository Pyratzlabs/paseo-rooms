// The OS launch URL carries only short-lived random key material. The relay
// handles a hash and opaque ciphertext, never the invitation or the key.
export const HANDOFF_ENDPOINT = "/api/agent-handoff";
export const HANDOFF_ORIGIN = "https://paseo-rooms.pyratz.com";
export const HANDOFF_TTL = 90_000;
export const HANDOFF_LIMIT = 8192;

export interface RoomJoin {
  inviteUrl: string;
  ownerName: string;
  provider: "codex" | "claude";
  room: string;
}

const encode = (data: Uint8Array) =>
  btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
function bytes(text: string) {
  const value = Uint8Array.from(
    atob(text.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0),
  );
  if (encode(value) !== text) throw new Error("Noncanonical handoff.");
  return value;
}
export function launchKey() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}
export async function ticket(key: string) {
  if (!/^[\w-]{43}$/.test(key)) throw new Error("Invalid handoff.");
  return encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes(key))),
  );
}
export async function secret(key: string) {
  return crypto.subtle.importKey("raw", bytes(key), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
export async function sealJoin(key: string, join: RoomJoin) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new TextEncoder().encode(
    JSON.stringify({ join, expires: Date.now() + HANDOFF_TTL }),
  );
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await secret(key),
    body,
  );
  const payload =
    (await ticket(key)) +
    "." +
    encode(new Uint8Array([...iv, ...new Uint8Array(encrypted)]));
  if (payload.length > HANDOFF_LIMIT) throw new Error("Handoff too large.");
  return payload;
}
export async function openJoin(key: string, payload: string): Promise<unknown> {
  if (payload.length > HANDOFF_LIMIT) throw new Error("Invalid handoff.");
  const data = bytes(payload);
  const raw = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12) },
    await secret(key),
    data.slice(12),
  );
  const { join, expires } = JSON.parse(new TextDecoder().decode(raw));
  const now = Date.now();
  if (
    !Number.isSafeInteger(expires) ||
    expires <= now ||
    expires > now + HANDOFF_TTL
  )
    throw new Error("Expired handoff.");
  return join;
}
