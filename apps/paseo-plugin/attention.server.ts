import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  actOnRoomAttention,
  roomAttentionFor,
  watchRoomAttention,
} from "../relay-web/src/room-attention";
import { attentionAction, attentionFeed } from "./attention.shared";
import { bindRoomTranscript } from "./room-transcript.server";

export function registerRoomAttention(plugin: PluginServerContext) {
  plugin.handle(attentionAction, async ({ agentId, id, response }) => {
    await actOnRoomAttention(agentId, id, response);
    return { ok: true as const };
  });
  plugin.handle(attentionFeed, ({ agentId }, { push, signal, paseo }) => {
    bindRoomTranscript(paseo);
    const send = () => {
      void push({ agentId, items: roomAttentionFor(agentId) }).catch(() => {});
    };
    const stop = watchRoomAttention((target) => {
      if (agentId === target) send();
    });
    signal.addEventListener("abort", stop, { once: true });
    send();
  });
  return watchRoomAttention((agentId, item) => {
    // Routine results appear in the host chat without interrupting its owner.
    if (!item || item.kind === "result") return;
    const body =
      item.kind === "admission"
        ? "A teammate wants to bring an agent. Compare the pairing code in your chat."
        : item.kind === "question"
          ? "A room question needs your answer."
          : "Someone mentioned you in a shared room.";
    // Keep room text, pairing codes and private metadata off lock screens.
    void plugin.notifications
      .send({
        title: "Paseo Rooms",
        body,
        key: item.kind === "mention" ? "room-host-mention" : item.id,
        open: { type: "agent", agentId },
      })
      .catch(() => {});
  });
}
