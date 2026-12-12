import type { Readable } from "node:stream";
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

const inlineDestination = destination.extend({
  control: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

export function receiveJoin(key: string, request: typeof fetch = fetch) {
  return pickup(key, request, false) as Promise<RoomJoin>;
}

export function receiveInlineJoin(key: string, request: typeof fetch = fetch) {
  return pickup(key, request, true) as Promise<RoomJoin & { control: string }>;
}

async function pickup(key: string, request: typeof fetch, inline: boolean) {
  const id = await ticket(key);
  // A launch may race the encrypted upload. Never follow redirects, select
  // a relay from a deep link or send the one-time decryption key to the relay.
  const signal = AbortSignal.timeout(inline ? 100_000 : 12000);
  for (let attempt = 0; attempt < (inline ? 53 : 7); attempt++) {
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
    const join = (inline ? inlineDestination : destination).parse(
      await openJoin(key, await response.text()),
    );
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

type Terminal = Readable & {
  isRaw: boolean;
  setRawMode: (enabled: boolean) => void;
};

/** Only for interactive --join. The launcher uses the strict stdin frame above. */
export async function promptJoin(
  input: Terminal,
  write: (status: string) => void,
  connect = receiveJoin,
) {
  const raw = input.isRaw;
  const prompt = "Paste the code here and press Return. Input is hidden. ";
  try {
    input.setRawMode(true);
    write(
      "Paseo Rooms · Select “Copy one-time code” in your room. Ctrl+C cancels.\n" +
        prompt,
    );
    let line = "";
    for await (const chunk of input.iterator({ destroyOnReturn: false })) {
      const text = chunk.toString("utf8");
      if (text === "\x03" || text === "\x04") {
        write("\n");
        return;
      }
      // Keep at most a key, CRLF and one overflow byte. Reject extra lines,
      // control characters and oversized pastes without echoing any content.
      line += text.slice(0, 46 - line.length);
      if (!/[\r\n]/.test(text)) continue;
      const code = /^([\w-]{43})(?:\r\n?|\n)$/.exec(line)?.[1];
      line = "";
      if (!code) {
        write(
          "\nInvalid code. Select “Copy one-time code” in the room.\n" + prompt,
        );
        continue;
      }
      write("\nConnecting…\n");
      // Let the terminal handle Ctrl+C while waiting for the relay.
      input.setRawMode(raw);
      try {
        return await connect(code);
      } catch {
        input.setRawMode(true);
        write(
          "Code expired or unavailable. Check your connection and copy a fresh one-time code.\n" +
            prompt,
        );
      }
    }
  } finally {
    input.pause();
    input.setRawMode(raw);
  }
}
