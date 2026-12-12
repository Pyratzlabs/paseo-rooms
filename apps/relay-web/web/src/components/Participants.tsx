import { useId, type ReactNode } from "react";
import type { RoomParticipant } from "../api";
import type { RoomAgentExchange } from "../../../shared/room-agents";
import { Egg } from "./Egg";

export function ActivityLabel({
  children,
  active = false,
  attention = false,
}: {
  children: ReactNode;
  active?: boolean;
  attention?: boolean;
}) {
  return (
    <span
      className={attention ? "room-activity needs-review" : "room-activity"}
    >
      {children}
      {active && (
        <span className="activity-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
    </span>
  );
}

export function AgentActivity({
  exchange,
  owned,
  inChat = false,
}: {
  exchange: RoomAgentExchange;
  owned: boolean;
  inChat?: boolean;
}) {
  if (exchange.status !== "pending") return null;
  switch (exchange.activity) {
    case "working":
      return <ActivityLabel active>Working</ActivityLabel>;
    case "consulting":
      return <ActivityLabel active>Waiting for the host agent</ActivityLabel>;
    case "review":
    case "draft":
      if (!owned) return <ActivityLabel>Awaiting owner review</ActivityLabel>;
      return (
        <ActivityLabel attention>
          {exchange.activity === "draft"
            ? inChat
              ? "Review the draft in Agent controls"
              : "Draft ready"
            : inChat
              ? "Review the question in Agent controls"
              : "Needs your review"}
        </ActivityLabel>
      );
    case "failed":
      return (
        <ActivityLabel attention={owned}>
          {owned && inChat
            ? "Couldn’t reply. Check Agent controls."
            : "Couldn’t reply"}
        </ActivityLabel>
      );
    default:
      return <ActivityLabel>Waiting for a reply</ActivityLabel>;
  }
}

export function ParticipantAvatar({ seed }: { seed: string }) {
  const tint = [...seed].reduce(
    (value, character) => (value * 31 + character.charCodeAt(0)) % 24,
    0,
  );
  return (
    <span
      className="participant-avatar"
      aria-hidden="true"
      style={{
        background: `linear-gradient(150deg, hsl(${266 + tint} 74% 57%), #571e9a)`,
      }}
    >
      <Egg />
    </span>
  );
}

function ParticipantList({
  participants,
  selfId,
  onMention,
}: {
  participants: RoomParticipant[];
  selfId?: string;
  onMention: (person: RoomParticipant) => void;
}) {
  return (
    <>
      <div className="participants-heading">
        <span>People</span>
        <span className="participant-count">{participants.length}</span>
      </div>
      <ul className="participant-list">
        {participants.map((participant) => (
          <li key={participant.id}>
            <ParticipantAvatar seed={participant.id} />
            <span className="participant-label">
              <button
                type="button"
                className="participant-name mention-person"
                title={`Mention @${participant.name} · Person`}
                aria-label={`Mention ${participant.name}, person`}
                onClick={() => onMention(participant)}
              >
                {participant.name}
              </button>
              {participant.id === selfId ? (
                <small className="participant-role">You</small>
              ) : participant.typing ? (
                <small
                  className="participant-role"
                  role="status"
                  aria-label={`${participant.name} is typing`}
                >
                  <ActivityLabel active>Typing</ActivityLabel>
                </small>
              ) : (
                participant.role === "host" && (
                  <span className="participant-role">
                    {participant.name === "Host" ? "Person" : "Room host"}
                  </span>
                )
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Participants({
  participants,
  children,
  selfId,
  onMention,
}: {
  participants: RoomParticipant[];
  children?: ReactNode;
  selfId?: string;
  onMention: (person: RoomParticipant) => void;
}) {
  return (
    <aside className="participants" aria-label="People in this room">
      <ParticipantList
        participants={participants}
        selfId={selfId}
        onMention={onMention}
      />
      {children}
    </aside>
  );
}

export function ParticipantsMenu({
  participants,
  children,
  selfId,
  onMention,
}: {
  participants: RoomParticipant[];
  children?: ReactNode;
  selfId?: string;
  onMention: (person: RoomParticipant) => void;
}) {
  const popover = useId();
  return (
    <>
      <button
        type="button"
        className="participants-trigger"
        popoverTarget={popover}
        aria-label={`People in this room (${participants.length})`}
      >
        <ParticipantAvatar seed="room-people" />
        <span className="participant-count">{participants.length}</span>
      </button>
      <aside
        className="participants-popover"
        id={popover}
        popover="auto"
        aria-label="People in this room"
      >
        <ParticipantList
          participants={participants}
          selfId={selfId}
          onMention={onMention}
        />
        {children}
      </aside>
    </>
  );
}
