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
}: {
  participants: RoomParticipant[];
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
              <span className="participant-name" title={participant.name}>
                {participant.name}
              </span>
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
}: {
  participants: RoomParticipant[];
  children?: ReactNode;
}) {
  return (
    <aside className="participants" aria-label="People in this room">
      <ParticipantList participants={participants} />
      {children}
    </aside>
  );
}

export function ParticipantsMenu({
  participants,
  children,
}: {
  participants: RoomParticipant[];
  children?: ReactNode;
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
        <ParticipantList participants={participants} />
        {children}
      </aside>
    </>
  );
}
