import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { parseAgentInvitation } from "../../relay-web/shared/agent-invitation.js";
import {
  HANDOFF_ENDPOINT,
  HANDOFF_ORIGIN,
  HANDOFF_LIMIT,
  ticket,
  openJoin,
  type RoomJoin,
} from "../../relay-web/src/relay/connector-handoff.js";

const label = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u);
const destination = z
  .object({
    room: label(240),
    ownerName: label(40),
    provider: z.enum(["codex", "claude"]),
    inviteUrl: z.string().max(4096),
  })
  .strict();

export async function receiveJoin(
  key: string,
  request: typeof fetch = fetch,
): Promise<RoomJoin> {
  const id = await ticket(key);
  // A launch may race the encrypted upload. Never follow redirects, select
  // a relay from a deep link or send the one-time decryption key to the relay.
  const signal = AbortSignal.timeout(12000);
  for (let attempt = 0; attempt < 7; attempt++) {
    if (attempt)
      await sleep(Math.min(200 * 2 ** attempt, 1800), undefined, { signal });
    const response = await request(HANDOFF_ORIGIN + HANDOFF_ENDPOINT, {
      signal,
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { "content-type": "application/octet-stream" },
      body: id,
    });
    if (response.status === 404) {
      await response.body?.cancel();
      continue;
    }
    if (
      response.status !== 200 ||
      Number(response.headers.get("content-length")) > HANDOFF_LIMIT
    )
      break;
    const join = destination.parse(await openJoin(key, await response.text()));
    const url = new URL(join.inviteUrl);
    const invite = parseAgentInvitation(join.inviteUrl, HANDOFF_ORIGIN);
    if (
      url.origin !== HANDOFF_ORIGIN ||
      url.search ||
      url.pathname !== "/r/" + invite.routeId ||
      invite.relay !== "wss://" + new URL(HANDOFF_ORIGIN).host ||
      !invite.ownerKey
    )
      break;
    return join;
  }
  throw new Error("Open Bring my agent to start a new connection.");
}

export async function readLaunchKey(input: AsyncIterable<Buffer>) {
  let key = "";
  for await (const chunk of input) {
    key += chunk.toString("utf8");
    if (key.length > 44) break;
    if (/^[\w-]{43}\n$/.test(key)) return key.trim();
  }
  throw new Error("Invalid launch.");
}
