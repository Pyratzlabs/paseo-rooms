import { normalizeRelayOrigin } from "../src/relay-target.js";

export function parseAgentInvitation(raw: string, defaultRelay: string) {
  if (raw.length > 4096) throw new Error("invalid_invitation");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("invalid_invitation");
  }
  const routeId = url.pathname.match(
    /\/r\/((?:o_)?[A-Za-z0-9_-]{43})\/?$/,
  )?.[1];
  const params = new URLSearchParams(url.hash.slice(1));
  const secret = params.get("i") ?? "";
  const key = params.get("hp") ?? "";
  const ownerKey = params.get("owner");
  const relay = normalizeRelayOrigin(params.get("relay") ?? defaultRelay);
  if (
    !normalizeRelayOrigin(url.origin) ||
    url.username ||
    url.password ||
    !relay ||
    !routeId ||
    params.get("v") !== "2" ||
    (ownerKey !== null &&
      (ownerKey !== secret || !/^[A-Za-z0-9_-]{43}$/.test(ownerKey))) ||
    !/^[A-Za-z0-9_-]{43}$/.test(secret) ||
    !/^[A-Za-z0-9+/]{43}=$/.test(key)
  )
    throw new Error("invalid_invitation");
  return { routeId, secret, key, relay, ...(ownerKey ? { ownerKey } : {}) };
}
