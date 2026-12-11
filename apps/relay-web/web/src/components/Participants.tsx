import { useId, type ReactNode } from "react";
import type { RoomParticipant } from "../api";
import egg from "./participant-egg.svg";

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
      <img src={egg} width="19" height="25" alt="" />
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
                title={`Mention ${participant.name}`}
                aria-label={`Mention ${participant.name}`}
                onClick={() => onMention(participant)}
              >
                {participant.name}
              </button>
              {participant.id === selfId && (
                <small className="participant-role">You</small>
              )}
              {participant.role === "host" && participant.name !== "Host" && (
                <span className="participant-role">Host</span>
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
