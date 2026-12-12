import {
  HANDOFF_ENDPOINT,
  HANDOFF_ORIGIN,
  sealJoin,
  launchKey,
  type RoomJoin,
} from "../../src/relay/connector-handoff.js";
import type { SecureInvite } from "./secure-room-client.js";

export function supportsLauncher(origin: string, relay: string) {
  return (
    origin === HANDOFF_ORIGIN &&
    relay === "wss://" + new URL(HANDOFF_ORIGIN).host
  );
}

export function prepareLaunch(
  invite: SecureInvite,
  relay: string,
  room: string,
  ownerName: string,
  provider: RoomJoin["provider"],
  origin = location.origin,
  request: typeof fetch = fetch,
) {
  if (!invite.ownerKey || !supportsLauncher(origin, relay))
    throw new Error("Personal room sharing is unavailable.");
  const key = launchKey();
  // Never send the browser's guest/resume secret, a session title, or the
  // raw invitation through the system URL handler.
  const link = new URL("/r/" + invite.routeId, origin);
  link.hash = new URLSearchParams({
    v: "2",
    i: invite.ownerKey,
    owner: invite.ownerKey,
    hp: invite.hostPublicKey,
    relay,
  }).toString();
  const ready = sealJoin(key, {
    inviteUrl: link.href,
    room,
    ownerName,
    provider,
  }).then(async (body) => {
    const res = await request(HANDOFF_ENDPOINT, {
      method: "POST",
      body,
      headers: { "content-type": "application/octet-stream" },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (res.status !== 201) throw new Error("Room connection unavailable.");
  });
  return { url: "paseorooms://join/" + key, key, ready };
}
