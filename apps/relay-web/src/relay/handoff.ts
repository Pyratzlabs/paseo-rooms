import { HANDOFF_TTL } from "./connector-handoff.js";

// Bounded one-use rendezvous. Retain tombstones to prevent duplicate pickup
// during the validity window. Only ciphertext is stored, never on disk.
export function handoffStore(capacity = 512) {
  const pending = new Map<string, { expires: number; value?: string }>();
  function expire(now: number) {
    for (const [id, item] of pending) {
      if (item.expires > now) break;
      pending.delete(id);
    }
  }
  function exchange(body: string, now = Date.now()): [number, string] {
    expire(now);
    const match = /^([\w-]{43})(?:\.([\w-]{40,}))?$/.exec(body);
    if (!match) return [400, ""];
    const [, id, value] = match;
    const item = pending.get(id);
    if (value) {
      if (item) return [409, ""];
      if (pending.size >= capacity) return [429, ""];
      pending.set(id, { value, expires: now + HANDOFF_TTL });
      return [201, ""];
    }
    if (!item) return [404, ""];
    if (!item.value) return [410, ""];
    const result = item.value;
    delete item.value;
    return [200, result];
  }
  return { exchange, expire };
}
