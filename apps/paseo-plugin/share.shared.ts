import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import {
  ROOM_DESCRIPTION_LIMIT,
  ROOM_NAME_LIMIT,
} from "../relay-web/shared/room-details";

export {
  ROOM_DESCRIPTION_LIMIT,
  ROOM_TITLE_LIMIT,
  ROOM_NAME_LIMIT,
  hostNameError,
} from "../relay-web/shared/room-details";

const SharedRoomSchema = z.object({
  token: z.string(),
  url: z.string(),
  label: z.string(),
  hostName: z.string().optional(),
  description: z.string().optional(),
  createdAt: z.string(),
});

/**
 * Mint a share link for one agent. Only the resulting public room URL crosses
 * back to the client — the admin token never leaves the server bundle.
 */
export const shareSessionRpc = defineRpc({
  // Plugin RPC names must match /^[a-z][a-z0-9._-]*$/ (lowercase only).
  name: "share-session",
  input: z.object({
    agentId: z.string().min(1),
    label: z.string().optional(),
    hostName: z.string().trim().max(ROOM_NAME_LIMIT).optional(),
    description: z.string().trim().max(ROOM_DESCRIPTION_LIMIT).optional(),
    relayOrigin: z.string().max(512).optional(),
    /** Trusted local IPC only; never returned from this RPC. */
    relayKey: z.string().min(1).max(4096).optional(),
    relayMode: z.enum(["auto", "legacy-key"]).optional(),
    rememberKey: z.boolean().optional(),
  }),
  output: z.object({
    url: z.string(),
    token: z.string(),
    /** True when this call had to boot the local room server itself. */
    startedServer: z.boolean(),
  }),
});

/** List the persisted links that belong to one focused agent. */
export const listShareSessionsRpc = defineRpc({
  name: "list-share-sessions",
  input: z.object({ agentId: z.string().min(1) }),
  output: z.object({ rooms: z.array(SharedRoomSchema) }),
});

/** Permanently invalidate one share link. */
export const revokeShareSessionRpc = defineRpc({
  name: "revoke-share-session",
  input: z.object({ agentId: z.string().min(1), token: z.string().min(1) }),
  output: z.object({ ok: z.literal(true) }),
});

/** Policy and credential availability only; never returns a credential. */
export const relayStatusRpc = defineRpc({
  name: "relay-status",
  input: z.object({
    relayOrigin: z.string().max(512).optional(),
    relayMode: z.enum(["auto", "legacy-key"]).optional(),
  }),
  output: z.object({
    relayOrigin: z.string(),
    registration: z.enum(["open", "key"]),
    hasSavedKey: z.boolean(),
    keySource: z.enum(["environment", "saved", "legacy", "none"]),
    rememberSupported: z.boolean(),
  }),
});

export const forgetRelayKeyRpc = defineRpc({
  name: "forget-relay-key",
  input: z.object({ relayOrigin: z.string().max(512) }),
  output: z.object({ ok: z.literal(true) }),
});
