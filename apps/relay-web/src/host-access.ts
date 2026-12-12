import { createHash, randomBytes } from "node:crypto";
import { publicRoomUrl, type SecureRoom } from "./rooms.js";
import type { RoomMember } from "./room-members.js";

// Keep this independent of both guest invitations and the relay registration
// credential. Nothing here is checkpointed or restored by the room server.
const tickets = new WeakMap<SecureRoom, Map<string, number>>();
const sessions = new WeakMap<RoomMember, { room: SecureRoom; proof: string }>();
const hash = (secret: string) =>
  createHash("sha256").update(secret).digest("base64url");

/** Only called from the local admin API, never from a guest-facing route. */
export function openHostRoom(room: SecureRoom): string | null {
  if (room.relayOrigin !== "wss://paseo-rooms.pyratz.com") return null;
  const pending = tickets.get(room) ?? new Map<string, number>();
  const secret = randomBytes(32).toString("base64url");
  pending.set(hash(secret), Date.now() + 90_000);
  if (pending.size > 8) pending.delete(pending.keys().next().value!);
  tickets.set(room, pending);
  // Never send the privilege to a configurable client or put it in a query.
  return (
    publicRoomUrl(room, "https://paseo-rooms.pyratz.com") +
    "&hostTicket=" +
    secret +
    (room.hostName ? "&namedHost=1" : "")
  );
}

export function authorizeHost(
  room: SecureRoom,
  member: RoomMember,
  secret: string,
): boolean {
  if (member.left) return false;
  const proof = hash(secret);
  // Reconnect requires the original browser membership AND the in-memory
  // ticket. A persisted guest identity alone cannot manage a room.
  const session = sessions.get(member);
  if (session?.room === room && session.proof === proof) return true;
  const pending = tickets.get(room);
  const deadline = pending?.get(proof);
  if (!deadline) return false;
  pending!.delete(proof);
  if (deadline <= Date.now()) return false;
  sessions.set(member, { room, proof });
  return true;
}
