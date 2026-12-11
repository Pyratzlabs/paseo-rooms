import { registerRoomAttention } from "./attention.server";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { registerRoomNotes } from "./room-notes.server";
import { registerConsultations } from "./consultation.server";
import { closeManagedRoomServer, resumeSavedRooms } from "./runtime.server";
import {
  relayStatus,
  forgetRelayKey,
  listShareSessions,
  revokeShareSession,
  shareSession,
} from "./share.server";
import {
  relayStatusRpc,
  forgetRelayKeyRpc,
  listShareSessionsRpc,
  revokeShareSessionRpc,
  shareSessionRpc,
} from "./share.shared";

export default function contribute(plugin: PluginServerContext) {
  resumeSavedRooms();
  plugin.handle(relayStatusRpc, relayStatus);
  plugin.handle(forgetRelayKeyRpc, forgetRelayKey);
  plugin.handle(shareSessionRpc, shareSession);
  plugin.handle(listShareSessionsRpc, listShareSessions);
  plugin.handle(revokeShareSessionRpc, revokeShareSession);
  registerConsultations(plugin);
  registerRoomNotes(plugin);
  const stopAttention = registerRoomAttention(plugin);
  return async () => {
    stopAttention();
    await closeManagedRoomServer();
  };
}
