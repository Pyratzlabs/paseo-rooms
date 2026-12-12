import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hostNameError } from "../shared/room-details.js";
import { isObject } from "../shared/room-attachments.js";
import { routeTokenForSecret } from "./relay/route-ownership.js";
import { normalizeRelayOrigin } from "./relay-target.js";
import type { SecureRoom } from "./rooms.js";
import type { RoomAgents } from "./room-agents.js";
import type { RoomMembers } from "./room-members.js";

const tokenPattern = /^(?:o_)?[A-Za-z0-9_-]{43}$/;
const keyPattern = /^[A-Za-z0-9+/]{43}=$/;
export const MAX_REPLAY_IDS = 512;

interface Checkpoint {
  members: ReturnType<RoomMembers["checkpoint"]>;
  agents: ReturnType<RoomAgents["checkpoint"]>;
}

// Keep recovery data out of room metadata, RPC responses and the browser build.
// The versioned checkpoint travels in the same atomic file as its invitation,
// so revoking a room also revokes all recovery information. Its encryption key
// is derived from the host-only key in that file. Host account access remains
// the security boundary, as it is for the invitation itself.
const checkpoints = new WeakMap<SecureRoom, () => Checkpoint>();
export function trackRoomState(room: SecureRoom, read: () => Checkpoint) {
  const saved = checkpoints.get(room)?.();
  checkpoints.set(room, read);
  return saved;
}

function checkpointKey(room: SecureRoom) {
  return Buffer.from(
    hkdfSync(
      "sha256",
      room.hostKeyPair.secretKey,
      room.token,
      "paseo-rooms:host-checkpoint:v1",
      32,
    ),
  );
}

function seal(room: SecureRoom) {
  const read = checkpoints.get(room);
  if (!read) return;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", checkpointKey(room), nonce);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(read())),
    cipher.final(),
  ]);
  return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
    "base64",
  );
}

function unseal(room: SecureRoom, sealed: unknown) {
  if (typeof sealed !== "string" || sealed.length > 1024 * 1024)
    throw new Error("Invalid room checkpoint");
  const data = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    checkpointKey(room),
    data.subarray(0, 12),
    { authTagLength: 16 },
  );
  decipher.setAuthTag(data.subarray(12, 28));
  // Only authenticated data written by this version of the host is decoded.
  const plaintext = Buffer.concat([
    decipher.update(data.subarray(28)),
    decipher.final(),
  ]);
  const saved: Checkpoint = JSON.parse(plaintext.toString("utf8"));
  checkpoints.set(room, () => saved);
}

function storePath(directory: string) {
  return path.join(directory, "secure-rooms");
}

function privateDirectory(directory: string, create = false) {
  if (create) fs.mkdirSync(directory, { mode: 0o700, recursive: true });
  const stat = fs.lstatSync(directory);
  if (
    !stat.isDirectory() ||
    (process.getuid &&
      (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))
  )
    throw new Error(
      "The invitation directory must be private to the host account.",
    );
}

function roomTokens(directory: string): string[] {
  const store = storePath(directory);
  if (!fs.existsSync(store)) return [];
  privateDirectory(store);
  return fs.readdirSync(store).filter((entry) => tokenPattern.test(entry));
}

export function hasSavedInvitations(directory: string) {
  return (
    roomTokens(directory).length > 0 ||
    fs.existsSync(path.join(directory, "rooms.json"))
  );
}

/** Each invite owns a directory. Updating replay state can never recreate a revoked invite. */
export function saveInvitation(
  directory: string,
  room: SecureRoom,
  create: boolean,
) {
  const store = storePath(directory);
  if (create) {
    const parent = fs.lstatSync(directory);
    if (
      !parent.isDirectory() ||
      (process.getuid &&
        (parent.uid !== process.getuid() || (parent.mode & 0o022) !== 0))
    )
      throw new Error(
        "The room data directory must be owned by the host and writable only by that account.",
      );
    privateDirectory(store, true);
  }
  const folder = path.join(store, room.token);
  if (create) fs.mkdirSync(folder, { mode: 0o700 });
  privateDirectory(folder);
  const target = path.join(folder, "invitation.json");
  const temporary = path.join(folder, randomUUID() + ".tmp");
  try {
    const fd = fs.openSync(temporary, "wx", 0o600);
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({
          version: 1,
          collaborationV1: seal(room),
          ...(room.agentsPaused && { agentsPaused: true }),
          agentId: room.agentId,
          label: room.label,
          hostName: room.hostName,
          description: room.description,
          createdAt: room.createdAt,
          inviteSecret: room.inviteSecret,
          hostPublicKey: room.hostPublicKey,
          hostSecretKey: Buffer.from(room.hostKeyPair.secretKey).toString(
            "base64",
          ),
          ownershipSecret: room.ownershipSecret,
          relayOrigin: room.relayOrigin,
          seenJoinAttemptIds: room.seenJoinAttemptIds,
        }),
      );
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, target);
  } catch (error) {
    if (create) fs.rmSync(folder, { recursive: true, force: true });
    throw error;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function restoreInvitations(directory: string): Map<string, SecureRoom> {
  const rooms = new Map<string, SecureRoom>();
  for (const token of roomTokens(directory)) {
    const folder = path.join(storePath(directory), token);
    try {
      privateDirectory(folder);
      // A crash before publishing a new invitation can leave an empty directory.
      const filename = path.join(folder, "invitation.json");
      if (!fs.existsSync(filename)) continue;
      const fd = fs.openSync(
        filename,
        fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
      );
      let r: unknown;
      try {
        const stat = fs.fstatSync(fd);
        if (
          !stat.isFile() ||
          stat.nlink !== 1 ||
          (process.getuid &&
            (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))
        )
          throw new Error("Invalid invitation file");
        r = JSON.parse(fs.readFileSync(fd, "utf8"));
      } finally {
        fs.closeSync(fd);
      }
      if (
        !isObject(r) ||
        r.version !== 1 ||
        typeof r.agentId !== "string" ||
        !r.agentId ||
        typeof r.label !== "string" ||
        typeof r.createdAt !== "string" ||
        (r.hostName !== undefined &&
          (typeof r.hostName !== "string" ||
            !r.hostName.trim() ||
            hostNameError(r.hostName))) ||
        (r.description !== undefined && typeof r.description !== "string") ||
        typeof r.inviteSecret !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(r.inviteSecret) ||
        typeof r.hostPublicKey !== "string" ||
        !keyPattern.test(r.hostPublicKey) ||
        typeof r.hostSecretKey !== "string" ||
        !keyPattern.test(r.hostSecretKey) ||
        (r.ownershipSecret !== undefined &&
          typeof r.ownershipSecret !== "string") ||
        (r.ownershipSecret === undefined
          ? token.startsWith("o_")
          : routeTokenForSecret(r.ownershipSecret) !== token) ||
        (r.relayOrigin !== undefined &&
          (typeof r.relayOrigin !== "string" ||
            normalizeRelayOrigin(r.relayOrigin) !== r.relayOrigin)) ||
        !Array.isArray(r.seenJoinAttemptIds) ||
        r.seenJoinAttemptIds.length > MAX_REPLAY_IDS ||
        !r.seenJoinAttemptIds.every(
          (id: unknown) =>
            typeof id === "string" && id.length > 0 && id.length <= 64,
        )
      )
        throw new Error("Invalid invitation");
      const room: SecureRoom = {
        ...(r.agentsPaused === true && { agentsPaused: true }),
        token,
        protocol: 2,
        agentId: r.agentId,
        label: r.label,
        createdAt: r.createdAt,
        hostName: r.hostName,
        description: r.description,
        ownershipSecret: r.ownershipSecret,
        inviteSecret: r.inviteSecret,
        hostPublicKey: r.hostPublicKey,
        relayOrigin: r.relayOrigin,
        hostKeyPair: {
          publicKey: Buffer.from(r.hostPublicKey, "base64"),
          secretKey: Buffer.from(r.hostSecretKey, "base64"),
        },
        seenJoinAttemptIds: r.seenJoinAttemptIds,
        seenClientRecordIds: [],
      };
      if (r.collaborationV1 !== undefined) {
        try {
          unseal(room, r.collaborationV1);
        } catch {
          // A damaged checkpoint must never grant access. Keep the invitation
          // usable and require new approval from the host.
          console.error(
            "Could not verify room state. Please pair agents again.",
          );
        }
      }
      rooms.set(token, room);
    } catch {
      console.error(
        "Could not safely restore a room invitation. Check the host data directory.",
      );
    }
  }
  return rooms;
}

export function revokeInvitation(directory: string, token: string) {
  const store = storePath(directory);
  const folder = path.join(store, token);
  const retired = path.join(store, ".revoked-" + randomUUID());
  // Detach atomically so a crash while removing contents cannot restore this room.
  try {
    fs.renameSync(folder, retired);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  try {
    fs.rmSync(retired, { recursive: true, force: true });
  } catch {
    // The logical revocation has succeeded. Continue disconnecting the live guests.
    console.error(
      "Could not remove retired invitation files from the host data directory.",
    );
  }
}
