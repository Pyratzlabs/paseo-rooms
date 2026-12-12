import { isObject, validId } from "./room-attachments.js";

export const ROOM_AGENTS_CAPABILITY = "roomAgents";
export const MAX_AGENT_QUESTION = 1024;
export const MAX_AGENT_ANSWER = 3072;
export const MAX_LEGACY_AGENT_TURN = 5000;
export const MAX_AGENT_TURN = 12_000;
export const isSourceMessageId = (id: unknown): id is string =>
  typeof id === "string" && id.length > 0 && id.length <= 256;

export interface RoomAgent {
  paused?: boolean;
  id: string;
  name: string;
  ownerName: string;
  offline?: boolean;
}

export interface RoomAgentRegistration extends RoomAgent {
  status: "pending" | "approved";
  pairingCode: string;
}

export const agentActivities = [
  "working",
  "review",
  "draft",
  "failed",
] as const;
export type AgentActivity = (typeof agentActivities)[number];
export function isAgentActivity(value: unknown): value is AgentActivity {
  return agentActivities.some((status) => value === status);
}

export interface RoomAgentExchange {
  activity?: AgentActivity | "consulting";
  /** Public facts returned by the host for this specific exchange. */
  hostAnswer?: string;
  id: string;
  timestamp?: string;
  sourceMessageId?: string;
  agentId: string;
  agentName: string;
  ownerName: string;
  askedBy: string;
  question: string;
  status: "pending" | "answered" | "closed";
  answer?: string;
  discussionId?: string;
}

export type OwnedRoomAgent = Pick<
  RoomAgentRegistration,
  "id" | "name" | "status"
> & {
  canSaveContext?: boolean;
  contextSaved?: boolean;
  contextQueued?: boolean;
};
export const validParticipantSecret = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

export interface RoomThread {
  hostInitiated?: boolean;
  conversation?: boolean;
  dialogue?: boolean;
  id: string;
  author: string;
  authorId: string;
  message: string;
  timestamp: string;
  participantIds: string[];
  status: "pending" | "answered" | "closed" | "sent";
  answer?: string;
  speaker?: string;
}

export interface RoomAgentCollaboration {
  conversation?: boolean;
  routing?: boolean;
  topicRouting?: boolean;
  dialogue?: boolean;
  hostConsultation?: boolean;
  paused?: boolean;
  threads?: RoomThread[];
  ownedAgents?: OwnedRoomAgent[];
  agentKey?: string;
  agents: RoomAgent[];
  exchanges: RoomAgentExchange[];
}

const shortName = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 40;

export function isRoomAgentCollaboration(
  value: unknown,
): value is RoomAgentCollaboration {
  if (
    !isObject(value) ||
    !Array.isArray(value.agents) ||
    !Array.isArray(value.exchanges)
  )
    return false;
  return (
    (value.conversation === undefined ||
      typeof value.conversation === "boolean") &&
    (value.routing === undefined || typeof value.routing === "boolean") &&
    (value.dialogue === undefined || typeof value.dialogue === "boolean") &&
    (value.hostConsultation === undefined ||
      typeof value.hostConsultation === "boolean") &&
    (value.topicRouting === undefined ||
      typeof value.topicRouting === "boolean") &&
    (value.paused === undefined || typeof value.paused === "boolean") &&
    (value.threads === undefined ||
      (Array.isArray(value.threads) &&
        value.threads.length <= 64 &&
        value.threads.every(
          (t) =>
            isObject(t) &&
            validId(t.id) &&
            validId(t.authorId) &&
            (t.hostInitiated === undefined ||
              (t.hostInitiated === true && t.conversation === true)) &&
            (t.conversation === undefined ||
              typeof t.conversation === "boolean") &&
            (t.dialogue === undefined || typeof t.dialogue === "boolean") &&
            shortName(t.author) &&
            typeof t.timestamp === "string" &&
            Number.isFinite(Date.parse(t.timestamp)) &&
            typeof t.message === "string" &&
            t.message.length <= 3072 &&
            Array.isArray(t.participantIds) &&
            t.participantIds.length <= 32 &&
            t.participantIds.every((id) => id === "host" || validId(id)) &&
            (t.status === "pending" ||
              t.status === "sent" ||
              t.status === "closed" ||
              t.status === "answered") &&
            (t.speaker === undefined || shortName(t.speaker)) &&
            (t.answer === undefined ||
              (typeof t.answer === "string" && t.answer.length <= 4096)),
        ))) &&
    (value.agentKey === undefined || validParticipantSecret(value.agentKey)) &&
    (value.ownedAgents === undefined ||
      (Array.isArray(value.ownedAgents) &&
        value.ownedAgents.length <= 4 &&
        value.ownedAgents.every(
          (a) =>
            isObject(a) &&
            validId(a.id) &&
            shortName(a.name) &&
            (a.canSaveContext === undefined ||
              typeof a.canSaveContext === "boolean") &&
            (a.contextSaved === undefined ||
              typeof a.contextSaved === "boolean") &&
            (a.contextQueued === undefined ||
              typeof a.contextQueued === "boolean") &&
            (a.status === "pending" || a.status === "approved"),
        ))) &&
    value.agents.length <= 4 &&
    value.exchanges.length <= 32 &&
    value.agents.every(
      (a) =>
        isObject(a) &&
        (a.offline === undefined || typeof a.offline === "boolean") &&
        validId(a.id) &&
        (a.paused === undefined || typeof a.paused === "boolean") &&
        shortName(a.name) &&
        shortName(a.ownerName),
    ) &&
    value.exchanges.every(
      (e) =>
        isObject(e) &&
        validId(e.id) &&
        (e.timestamp === undefined ||
          (typeof e.timestamp === "string" &&
            e.timestamp.length <= 32 &&
            Number.isFinite(Date.parse(e.timestamp)))) &&
        (e.sourceMessageId === undefined ||
          isSourceMessageId(e.sourceMessageId)) &&
        (validId(e.agentId) ||
          (e.agentId === "host-agent" && validId(e.discussionId))) &&
        (e.activity === undefined ||
          e.activity === "consulting" ||
          isAgentActivity(e.activity)) &&
        shortName(e.agentName) &&
        shortName(e.ownerName) &&
        shortName(e.askedBy) &&
        typeof e.question === "string" &&
        e.question.length > 0 &&
        e.question.length <= MAX_AGENT_TURN &&
        (e.hostAnswer === undefined ||
          (typeof e.hostAnswer === "string" &&
            e.hostAnswer.length > 0 &&
            e.hostAnswer.length <= 800 &&
            !/[\r\n]/.test(e.hostAnswer))) &&
        (e.discussionId === undefined || validId(e.discussionId)) &&
        (e.status === "answered"
          ? typeof e.answer === "string" &&
            e.answer.length > 0 &&
            e.answer.length <=
              (e.agentId === "host-agent" ? MAX_AGENT_TURN : MAX_AGENT_ANSWER)
          : (e.status === "pending" || e.status === "closed") &&
            e.answer === undefined),
    )
  );
}
