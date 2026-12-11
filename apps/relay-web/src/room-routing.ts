import { createHash, randomUUID } from "node:crypto";
import {
  isObject,
  validId,
  MAX_MESSAGE_BYTES,
} from "../shared/room-attachments.js";
import { isQuietMessage, suggestedAgents } from "../shared/room-routing.js";
import type { RoomAgents } from "./room-agents.js";
import type { RoomMember } from "./room-members.js";
import type { RoomParticipant } from "./presence.js";

type Receipt = { fingerprint: string; id: Promise<string> };
const receipts = new WeakMap<RoomAgents, Map<string, Receipt>>();

function targetIds(input: unknown, special: string, max: number) {
  if (
    !Array.isArray(input) ||
    input.length > max ||
    new Set(input).size !== input.length ||
    !input.every((id) => id === special || validId(id))
  )
    throw new Error("invalid_recipient");
  return input as string[];
}

function stripAddresses(text: string, names: string[]) {
  const sorted = names.sort((a, b) => b.length - a.length);
  for (const name of sorted) {
    const literal = name
      .normalize("NFC")
      .replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
    text = text.replace(
      new RegExp(
        "(^|\\s)@" + literal + "(?![\\p{L}\\p{M}\\p{N}_-])[,：:]?\\s*",
        "giu",
      ),
      "$1",
    );
  }
  return text.trim();
}

/** The host resolves every ID against the authenticated room. A stale selection
 * must never spill a message into the private host session as a fallback. */
export async function routeMessage(
  agents: RoomAgents,
  member: RoomMember,
  roster: RoomParticipant[],
  input: unknown,
  rateLimit: () => boolean,
  native: (message: string, id: string) => Promise<void>,
  mentionHost: (message: string) => void,
): Promise<string> {
  if (
    !isObject(input) ||
    !validId(input.submissionKey) ||
    typeof input.message !== "string" ||
    !input.message.trim() ||
    Buffer.byteLength(input.message) > MAX_MESSAGE_BYTES
  )
    throw new Error("invalid_question");
  const mode = input.mode;
  const message = input.message.trim();
  const agentIds = targetIds(input.agentIds, "host-agent", 4);
  const participantIds = targetIds(input.participantIds, "host", 32);
  if (
    !(mode === "auto" || mode === "direct" || mode === "people") ||
    (mode !== "direct" && agentIds.length) ||
    (mode === "auto" && participantIds.length) ||
    (mode === "direct" && !agentIds.length && !participantIds.length) ||
    (agentIds.includes("host-agent") && agentIds.length > 1)
  )
    throw new Error("invalid_recipient");
  const key = member.id + ":" + input.submissionKey;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([mode, message, agentIds, participantIds]))
    .digest("hex");
  let seen = receipts.get(agents);
  if (!seen) receipts.set(agents, (seen = new Map()));
  const prior = seen.get(key);
  if (prior) {
    if (prior.fingerprint !== fingerprint)
      throw new Error("submission_changed");
    return prior.id;
  }
  const people = participantIds.map((id) => {
    const p = roster.find((person) => person.id === id);
    if (!p) throw new Error("invalid_recipient");
    return p;
  });
  const available = agents.snapshot().agents;
  const explicitlyHost = agentIds.includes("host-agent");
  if (agents.paused && agentIds.length) throw new Error("agent_paused");
  const recipients =
    mode === "auto" && !agents.paused
      ? suggestedAgents(
          message,
          available,
          agents.ownedBy(member.id).map((a) => a.id),
        )
      : agentIds
          .filter((id) => id !== "host-agent")
          .map((id) => {
            const target = available.find((a) => a.id === id);
            if (!target || target.paused) throw new Error("agent_unavailable");
            return target;
          });
  const toHost =
    explicitlyHost ||
    (mode === "auto" &&
      !agents.paused &&
      !isQuietMessage(message) &&
      recipients.length === 0);
  if (!rateLimit()) throw new Error("rate_limited");
  let result: Promise<string>;
  if (toHost) {
    const id = randomUUID();
    result = native(message, id).then(() => id);
  } else {
    const question =
      mode === "direct"
        ? stripAddresses(
            message.normalize("NFC"),
            [...recipients, ...people].map((a) => a.name),
          )
        : message;
    result = Promise.resolve(
      agents.post(
        member.id,
        member.name,
        message,
        participantIds,
        recipients,
        question,
        mode === "direct",
      ),
    );
  }
  if (seen.size >= 512) seen.delete(seen.keys().next().value!);
  seen.set(key, { fingerprint, id: result });
  if (participantIds.includes("host")) mentionHost(message);
  return result;
}
