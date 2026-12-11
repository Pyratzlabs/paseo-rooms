import { isObject, validId } from "./room-attachments.js";

export const ROOM_AGENTS_CAPABILITY = "roomAgents";
export const MAX_AGENT_QUESTION = 1024;
export const MAX_AGENT_ANSWER = 3072;
export const MAX_AGENT_TURN = 5000;

export interface RoomAgent {
  id: string;
  name: string;
  ownerName: string;
}

export interface RoomAgentRegistration extends RoomAgent {
  status: "pending" | "approved";
  pairingCode: string;
}

export interface RoomAgentExchange {
  id: string;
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
>;
export const validParticipantSecret = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);

export interface RoomAgentCollaboration {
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
    (value.agentKey === undefined || validParticipantSecret(value.agentKey)) &&
    (value.ownedAgents === undefined ||
      (Array.isArray(value.ownedAgents) &&
        value.ownedAgents.length <= 4 &&
        value.ownedAgents.every(
          (a) =>
            isObject(a) &&
            validId(a.id) &&
            shortName(a.name) &&
            (a.status === "pending" || a.status === "approved"),
        ))) &&
    value.agents.length <= 4 &&
    value.exchanges.length <= 32 &&
    value.agents.every(
      (a) =>
        isObject(a) &&
        validId(a.id) &&
        shortName(a.name) &&
        shortName(a.ownerName),
    ) &&
    value.exchanges.every(
      (e) =>
        isObject(e) &&
        validId(e.id) &&
        validId(e.agentId) &&
        shortName(e.agentName) &&
        shortName(e.ownerName) &&
        shortName(e.askedBy) &&
        typeof e.question === "string" &&
        e.question.length > 0 &&
        e.question.length <= MAX_AGENT_TURN &&
        (e.discussionId === undefined || validId(e.discussionId)) &&
        (e.status === "answered"
          ? typeof e.answer === "string" &&
            e.answer.length > 0 &&
            e.answer.length <= MAX_AGENT_ANSWER
          : (e.status === "pending" || e.status === "closed") &&
            e.answer === undefined),
    )
  );
}
