import { isObject, validId } from "../../shared/room-attachments.js";
import { isProtectedRoomRoute } from "../../src/relay/protocol.js";
import { sanitizeDisplayName } from "./name.js";
import { inviteRelayOrigin } from "./relay-origin.js";
import {
  secureInviteFromLocation,
  type SecureInvite,
} from "./secure-room-client.js";

const HISTORY_KEY = "paseoRoomsInviteEntry";

interface InviteEntry {
  id: string;
  path: string;
  routeId: string;
}

interface RoomIdentity {
  invite: SecureInvite | null;
  name: string | null;
  missingInvite: boolean;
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
  kind: "questions" | "last-event",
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
): { invite: SecureInvite; name: string | null } | null {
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
    const invite = secureInviteFromLocation(routeId);
    return { invite, name: null, missingInvite: !invite };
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

/** Call with a display name only after the host welcomes the guest. */
export function persistSecureRoomIdentity(
  invite: SecureInvite,
  name?: string,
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
        JSON.stringify({ path: entry.path, invite, name: acceptedName }),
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
    });
    sessionStorage.setItem(key, persisted);
    if (sessionStorage.getItem(key) !== persisted) return;

    // Keep invite material out of history.state and retain the fragment if
    // browser policy prevents either half of the save.
    const state: unknown = history.state;
    try {
      history.replaceState(
        { ...(isObject(state) ? state : {}), [HISTORY_KEY]: entry },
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
