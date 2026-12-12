import { ROOM_NAME_LIMIT } from "../shared/room-details.js";

export interface RoomParticipant {
  id: string;
  name: string;
  role: "host" | "collaborator";
  typing?: boolean;
}

/** Keep public display names short and unable to imitate timeline markup. */
export function sanitizeParticipantName(raw: unknown): string | null {
  if (typeof raw !== "string" || /[\n\r]/.test(raw)) return null;
  const name = raw
    .replace(/[\[\]]/g, "")
    .trim()
    .slice(0, ROOM_NAME_LIMIT);
  return name.length > 0 ? name : null;
}

/** Parse the only browser-to-room live frame accepted by this feature. */
export function parsePresenceHello(raw: string): string | null {
  if (raw.length > 512) return null;
  try {
    const frame = JSON.parse(raw) as { type?: unknown; name?: unknown };
    return frame.type === "hello" ? sanitizeParticipantName(frame.name) : null;
  } catch {
    return null;
  }
}

/** In-memory, per-socket room presence. It is intentionally not identity/auth. */
export class RoomPresence<Socket extends object> {
  private nextId = 1;
  private participants = new Map<Socket, RoomParticipant>();

  constructor(private readonly hostName = "Host") {}

  join(
    socket: Socket,
    rawName: unknown,
    memberId?: string,
    asHost = false,
  ): boolean {
    const name = sanitizeParticipantName(rawName);
    if (!name) return false;
    const existing = this.participants.get(socket);
    if (existing) return false;
    this.participants.set(socket, {
      id: asHost ? "host" : (memberId ?? `participant-${this.nextId++}`),
      name,
      role: asHost ? "host" : "collaborator",
    });
    return true;
  }

  setTyping(socket: Socket, typing: boolean): boolean {
    const participant = this.participants.get(socket);
    if (!participant || !!participant.typing === typing) return false;
    if (typing) participant.typing = true;
    else delete participant.typing;
    return true;
  }

  leave(socket: Socket): boolean {
    const departing = this.participants.get(socket);
    if (!departing) return false;
    this.participants.delete(socket);
    // A resumed browser can overlap its previous connection. Only broadcast a
    // departure once all connections for the same participant have closed.
    return (
      !!departing.typing ||
      ![...this.participants.values()].some((p) => p.id === departing.id)
    );
  }

  list(): RoomParticipant[] {
    const unique = new Map<string, RoomParticipant>();
    unique.set("host", { id: "host", name: this.hostName, role: "host" });
    for (const p of this.participants.values()) {
      if (!unique.get(p.id)?.typing) unique.set(p.id, { ...p });
    }
    return [...unique.values()];
  }
}
