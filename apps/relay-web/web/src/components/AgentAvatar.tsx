import { Egg } from "./Egg";
import type {
  RoomAgentExchange,
  RoomThread,
} from "../../../shared/room-agents";

export function AgentAvatar() {
  return (
    <span className="agent-avatar" aria-hidden="true">
      <Egg agent />
    </span>
  );
}

export function AgentName({ name }: { name: string }) {
  return (
    <span className="agent-name">
      <AgentAvatar />
      <bdi>{name}</bdi>
    </span>
  );
}

export function ExchangeByline({
  exchange,
  thread,
}: {
  exchange: RoomAgentExchange;
  thread?: RoomThread;
}) {
  // Routed discussions start with the human author. In older paired
  // consultations only the first question shares the discussion ID.
  const agentAsked = thread
    ? exchange.askedBy !== thread.author
    : exchange.discussionId
      ? exchange.id !== exchange.discussionId
      : exchange.askedBy === "Host agent";
  return (
    <>
      {agentAsked ? (
        <AgentName name={exchange.askedBy} />
      ) : (
        <bdi>{exchange.askedBy}</bdi>
      )}{" "}
      → <AgentName name={exchange.agentName} />
    </>
  );
}
