import { createHash, randomUUID } from "node:crypto";
import {
  isObject,
  validId,
  MAX_MESSAGE_BYTES,
} from "../shared/room-attachments.js";
import type { ConversationHost } from "./conversation-host.js";
import { MAX_AGENT_ANSWER } from "../shared/room-agents.js";
import {
  conversationAgents,
  isQuietMessage,
  suggestedAgents,
} from "../shared/room-routing.js";
import { discussionIntent } from "../shared/discussion-intent.js";
import type { ConsultHost } from "./consult-host.js";
import { requestsHostConsultation } from "../shared/host-consultation.js";
import type { RoomAgents } from "./room-agents.js";
import type { RoomMember } from "./room-members.js";
import type { RoomParticipant } from "./presence.js";

type Receipt = { fingerprint: string; id: Promise<string> };
const receipts = new WeakMap<RoomAgents, Map<string, Receipt>>();

// Keep only successful sends in the last minute. Key by the host's room
// instance so reconnects share a budget and closed rooms can be collected.
const chatWindows = new WeakMap<
  RoomAgents,
  { posts: { memberId: string; at: number }[]; hostMentions: number[] }
>();
const WINDOW_MS = 60_000;
const MEMBER_LIMIT = 20;
const ROOM_LIMIT = 60;
const HOST_MENTION_LIMIT = 10;

function admitMessage(
  agents: RoomAgents,
  memberId: string,
  mentionsHost: boolean,
  agentLimit?: () => boolean,
) {
  const now = Date.now();
  const recent = chatWindows.get(agents);
  const posts = recent?.posts.filter((p) => now - p.at < WINDOW_MS) ?? [];
  const hostMentions =
    recent?.hostMentions.filter((at) => now - at < WINDOW_MS) ?? [];
  // A mixed request must pass the host alert limit before charging an agent.
  if (mentionsHost && hostMentions.length >= HOST_MENTION_LIMIT) return false;
  if (agentLimit) {
    if (!agentLimit()) return false;
  } else {
    if (
      posts.length >= ROOM_LIMIT ||
      posts.filter((post) => post.memberId === memberId).length >= MEMBER_LIMIT
    )
      return false;
    posts.push({ memberId, at: now });
  }
  if (mentionsHost) hostMentions.push(now);
  chatWindows.set(agents, { posts, hostMentions });
  return true;
}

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
  consult?: ConsultHost,
  host?: ConversationHost,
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
  const conversation = input.conversation === true;
  if (
    conversation &&
    (!host || input.dialogue || input.hostConsultation || input.topicRouting)
  )
    throw new Error("invalid_recipient");
  const agentIds = targetIds(
    input.agentIds,
    "host-agent",
    conversation ? 5 : 4,
  );
  const participantIds = targetIds(input.participantIds, "host", 32);
  const dialogue = input.dialogue === true;
  if (
    (dialogue &&
      (mode !== "direct" ||
        agentIds.length < 1 ||
        agentIds.length > 2 ||
        input.hostConsultation === true ||
        typeof input.dialoguePartner !== "string")) ||
    !(mode === "auto" || mode === "direct" || mode === "people") ||
    (mode !== "direct" && agentIds.length) ||
    (mode === "auto" && participantIds.length) ||
    (mode === "direct" && !agentIds.length && !participantIds.length) ||
    (!conversation &&
      !dialogue &&
      agentIds.includes("host-agent") &&
      agentIds.length > 1)
  )
    throw new Error("invalid_recipient");
  // Legacy composers previewed label matches only. Use topic suggestions
  // when the sender echoed this host’s routing capability.
  const topicRouting = mode === "auto" && input.topicRouting === true;
  const mayConsult =
    input.hostConsultation === true &&
    mode === "direct" &&
    agentIds.length === 1 &&
    agentIds[0] !== "host-agent";
  const key = createHash("sha256")
    .update(member.id + ":" + input.submissionKey)
    .digest("base64url");
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        mode,
        message,
        agentIds,
        participantIds,
        topicRouting,
        ...(conversation ? ["conversation"] : []),
        ...(mayConsult ? [true] : []),
        ...(dialogue ? ["dialogue", input.dialoguePartner] : []),
      ]),
    )
    .digest("hex");
  let seen = receipts.get(agents);
  if (!seen) receipts.set(agents, (seen = new Map()));
  const prior = seen.get(key) ?? agents.submission(key);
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
      ? conversation
        ? conversationAgents(
            available,
            agents.ownedBy(member.id).map((a) => a.id),
          )
        : suggestedAgents(
            message,
            available,
            agents.ownedBy(member.id).map((a) => a.id),
            topicRouting,
          )
      : agentIds
          .filter((id) => id !== "host-agent")
          .map((id) => {
            const target = available.find((a) => a.id === id);
            if (!target || target.paused) throw new Error("agent_unavailable");
            return target;
          });
  const chat = conversation && mode !== "people" && !agents.paused;
  const toHost =
    chat ||
    (explicitlyHost && !dialogue) ||
    (mode === "auto" &&
      !agents.paused &&
      !isQuietMessage(message, topicRouting) &&
      recipients.length === 0);
  const mentionsHost = participantIds.includes("host");
  // Charge the resolved destination, including automatic and paused routes.
  const admit = () =>
    admitMessage(
      agents,
      member.id,
      mentionsHost,
      toHost || recipients.length ? rateLimit : undefined,
    );
  let result: Promise<string>;
  if (chat && host && available.length && message.length <= MAX_AGENT_ANSWER) {
    result = Promise.resolve(
      agents.converse(
        member.id,
        member.name,
        message,
        participantIds,
        recipients,
        admit,
        { key, fingerprint },
        host,
        rateLimit,
      ),
    );
  } else if (toHost) {
    if (recipients.length) throw new Error("invalid_question");
    if (!admit()) throw new Error("rate_limited");
    const id = randomUUID();
    result = native(message, id).then(() => id);
  } else {
    const question =
      mode === "direct"
        ? stripAddresses(
            message.normalize("NFC"),
            [...recipients, ...people]
              .map((a) => a.name)
              .concat(explicitlyHost ? ["Host agent"] : []),
          )
        : message;
    const introduction = dialogue
      ? discussionIntent(question, agentIds, available)
      : undefined;
    if (
      introduction === "ambiguous" ||
      (dialogue &&
        (!introduction ||
          introduction.second !== input.dialoguePartner ||
          (introduction.second === "host-agent" && !consult)))
    )
      throw new Error("invalid_recipient");
    // Resolve again against the live roster, including an implicitly named partner.
    // If the preview is stale, never replace either participant.
    const audience = introduction
      ? [introduction.first, introduction.second]
          .filter((id) => id !== "host-agent")
          .map((id) => {
            const target = available.find((agent) => agent.id === id);
            if (!target || target.paused || target.offline)
              throw new Error("agent_unavailable");
            return target;
          })
      : recipients;
    result = Promise.resolve(
      agents.post(
        member.id,
        member.name,
        message,
        participantIds,
        audience,
        question,
        mode === "direct",
        admit,
        { key, fingerprint },
        mayConsult && requestsHostConsultation(question) ? consult : undefined,
        introduction
          ? {
              topic: introduction.topic,
              host: introduction.second === "host-agent" ? consult : undefined,
            }
          : undefined,
      ),
    );
  }
  if (seen.size >= 512) seen.delete(seen.keys().next().value!);
  seen.set(key, { fingerprint, id: result });
  if (mentionsHost) mentionHost(message);
  return result;
}
