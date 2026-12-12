import { validParticipantSecret } from "../../shared/room-agents.js";
import { isObject, validId } from "../../shared/room-attachments.js";
import { isProtectedRoomRoute } from "../../src/relay/protocol.js";
import { sanitizeDisplayName } from "./name.js";
import { inviteRelayOrigin } from "./relay-origin.js";
import {
  secureInviteFromLocation,
  type SecureInvite,
} from "./secure-room-client.js";

const HISTORY_KEY = "paseoRoomsInviteEntry";
const LEFT_KEY = "paseoRoomsLeft";
const EXIT_REASON = "paseoRoomsExitReason";

export type RoomExitReason = "left" | "revoked" | "forgotten";

interface InviteEntry {
  id: string;
  path: string;
  routeId: string;
}

interface RoomIdentity {
  invite: SecureInvite | null;
  /** Memory only. This field must never enter a guest invitation or storage. */
  hostTicket?: string;
  name: string | null;
  missingInvite: boolean;
  participantSecret?: string;
  leaving?: boolean;
  pendingRemoval?: string;
  agentOnly?: boolean;
  left?: boolean;
  exitReason?: RoomExitReason;
}

function currentPath(): string {
  return location.pathname + location.search;
}

function hasFragment(): boolean {
  return Boolean(location.hash) || location.href.endsWith("#");
}

function currentEntry(routeId: string): InviteEntry | null {
  const state: unknown = history.state;
  const entry = isObject(state) ? state[HISTORY_KEY] : null;
  if (
    !isObject(entry) ||
    !validId(entry.id) ||
    typeof entry.path !== "string" ||
    entry.path !== currentPath() ||
    entry.routeId !== routeId
  )
    return null;
  return { id: entry.id, path: entry.path, routeId };
}

function storageKey(entry: InviteEntry): string {
  return `paseo-rooms:invite:${entry.routeId}:${entry.id}`;
}

export function roomAlertStorageKey(
  routeId: string | null,
  kind: "questions" | "last-event" | "reading-point",
): string | null {
  const entry = routeId && !hasFragment() ? currentEntry(routeId) : null;
  return entry ? `paseo-rooms:${kind}:${entry.routeId}:${entry.id}` : null;
}

function sameInvite(left: SecureInvite | null, right: SecureInvite): boolean {
  return (
    left !== null &&
    left.routeId === right.routeId &&
    left.inviteSecret === right.inviteSecret &&
    left.hostPublicKey === right.hostPublicKey &&
    left.relayOrigin === right.relayOrigin
  );
}

function readStoredIdentity(
  entry: InviteEntry,
): Omit<RoomIdentity, "missingInvite"> | null {
  const raw = sessionStorage.getItem(storageKey(entry));
  if (!raw) return null;
  const stored: unknown = JSON.parse(raw);
  if (!isObject(stored) || stored.path !== entry.path) return null;
  const invite = stored.invite;
  if (
    !isObject(invite) ||
    invite.routeId !== entry.routeId ||
    typeof invite.inviteSecret !== "string" ||
    !invite.inviteSecret ||
    typeof invite.hostPublicKey !== "string" ||
    !invite.hostPublicKey
  )
    return null;
  const relayOrigin =
    typeof invite.relayOrigin === "string"
      ? inviteRelayOrigin(invite.relayOrigin)
      : null;
  if (invite.relayOrigin !== undefined && !relayOrigin) return null;
  return {
    ...(validParticipantSecret(stored.participantSecret)
      ? { participantSecret: stored.participantSecret }
      : {}),
    ...(validId(stored.pendingRemoval)
      ? { pendingRemoval: stored.pendingRemoval }
      : {}),
    ...(stored.leaving === true ? { leaving: true } : {}),
    invite: {
      routeId: entry.routeId,
      inviteSecret: invite.inviteSecret,
      hostPublicKey: invite.hostPublicKey,
      relayOrigin: relayOrigin ?? undefined,
    },
    name:
      typeof stored.name === "string" ? sanitizeDisplayName(stored.name) : null,
  };
}

export function readSecureRoomIdentity(routeId: string | null): RoomIdentity {
  if (!routeId) return { invite: null, name: null, missingInvite: false };
  if (hasFragment()) {
    if (new URLSearchParams(location.hash.slice(1)).has("owner"))
      return { invite: null, name: null, missingInvite: true, agentOnly: true };
    const invite = secureInviteFromLocation(routeId);
    const hash = new URLSearchParams(location.hash.slice(1));
    const ticket = hash.get("hostTicket");
    const hostTicket =
      invite?.relayOrigin === "wss://paseo-rooms.pyratz.com" &&
      location.origin === "https://paseo-rooms.pyratz.com" &&
      validParticipantSecret(ticket)
        ? ticket
        : undefined;
    return {
      invite,
      // Skip the name prompt on private launches. Only the authenticated
      // welcome can supply the actual host name and privileges.
      name: hostTicket && hash.get("namedHost") === "1" ? "Host" : null,
      missingInvite: !invite,
      ...(hostTicket && { hostTicket }),
    };
  }
  if (isObject(history.state) && history.state[LEFT_KEY] === routeId) {
    const reason = history.state[EXIT_REASON];
    return {
      invite: null,
      name: null,
      missingInvite: false,
      left: true,
      exitReason:
        reason === "revoked" || reason === "forgotten" ? reason : "left",
    };
  }
  const entry = currentEntry(routeId);
  if (!entry)
    return {
      invite: null,
      name: null,
      missingInvite: isProtectedRoomRoute(routeId),
    };
  try {
    const identity = readStoredIdentity(entry);
    if (identity) return { ...identity, missingInvite: false };
  } catch {
    // The browser may have cleared storage or made it unavailable.
  }
  return { invite: null, name: null, missingInvite: true };
}

// Drop the extra privilege even if session storage is disabled and the guest
// invitation needs to stay in the address bar for reloads.
export function scrubHostTicket(): void {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (!hash.has("hostTicket")) return;
  hash.delete("hostTicket");
  hash.delete("namedHost");
  history.replaceState(
    history.state,
    "",
    currentPath() + "#" + hash.toString(),
  );
}

/** Call with a display name only after the host welcomes the guest. */
export function persistSecureRoomIdentity(
  invite: SecureInvite,
  name?: string,
  participantSecret?: string,
): void {
  try {
    const acceptedName = name === undefined ? null : sanitizeDisplayName(name);
    if (!hasFragment()) {
      const entry = currentEntry(invite.routeId);
      if (!entry || !acceptedName) return;
      const stored = readStoredIdentity(entry);
      if (!stored || !sameInvite(stored.invite, invite)) return;
      sessionStorage.setItem(
        storageKey(entry),
        JSON.stringify({
          path: entry.path,
          ...stored,
          invite,
          name: acceptedName,
          participantSecret,
        }),
      );
      return;
    }

    if (!sameInvite(secureInviteFromLocation(invite.routeId), invite)) return;
    const entry = {
      id: crypto.randomUUID(),
      path: currentPath(),
      routeId: invite.routeId,
    };
    const key = storageKey(entry);
    const persisted = JSON.stringify({
      path: entry.path,
      invite,
      name: acceptedName,
      participantSecret,
    });
    sessionStorage.setItem(key, persisted);
    if (sessionStorage.getItem(key) !== persisted) return;

    // Keep invite material out of history.state and retain the fragment if
    // browser policy prevents either half of the save.
    const state: unknown = history.state;
    try {
      history.replaceState(
        {
          ...(isObject(state) ? state : {}),
          [LEFT_KEY]: undefined,
          [EXIT_REASON]: undefined,
          [HISTORY_KEY]: entry,
        },
        "",
        entry.path,
      );
    } catch {
      sessionStorage.removeItem(key);
    }
  } catch {
    // The current page can still use its invite when storage is disabled.
  }
}

/** Queue only an explicit action on this tab’s host-issued membership. */
function updateRoomExitState(
  routeId: string,
  change: { leaving?: true; pendingRemoval?: string },
) {
  try {
    const entry = currentEntry(routeId);
    if (!entry) return;
    const saved = readStoredIdentity(entry);
    if (saved)
      sessionStorage.setItem(
        storageKey(entry),
        JSON.stringify({ ...saved, ...change, path: entry.path }),
      );
  } catch {
    // The open page can still complete the request if storage is unavailable.
  }
}

export function queueRoomDeparture(routeId: string) {
  updateRoomExitState(routeId, { leaving: true });
}
export function queueAgentRemoval(routeId: string, id?: string) {
  updateRoomExitState(routeId, { pendingRemoval: id });
}

export function forgetRoomIdentity(
  routeId: string,
  reason: RoomExitReason = "left",
) {
  const entry = currentEntry(routeId);
  try {
    if (entry) {
      for (const kind of [
        "last-event",
        "questions",
        "reading-point",
      ] as const) {
        const key = roomAlertStorageKey(routeId, kind);
        if (key) sessionStorage.removeItem(key);
      }
      sessionStorage.removeItem(storageKey(entry));
    }
  } catch {
    /* Still mark the history entry as closed. */
  }
  const state: Record<string, unknown> = {
    ...(isObject(history.state) ? history.state : {}),
    [LEFT_KEY]: routeId,
    [EXIT_REASON]: reason,
  };
  delete state[HISTORY_KEY];
  // Strip any invite fragment even if the earlier storage write was unavailable.
  try {
    history.replaceState(state, "", currentPath());
  } catch {
    /* In-memory fallback. */
  }
}
