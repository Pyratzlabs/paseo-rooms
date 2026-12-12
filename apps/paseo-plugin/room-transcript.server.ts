import type { PaseoAgentTimelineHandle } from "@getpaseo/client";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { ROOM_NOTE_LENGTH } from "../relay-web/shared/private-room-note";
import { setRoomTranscriptWriter } from "../relay-web/src/room-transcript.js";
import { roomMessage, roomMessageData } from "./room-transcript.shared";

// Paseo provides the plugin-scoped API only inside callbacks. A restored room
// may get it from the chat footer or an agent open before anyone shares again.
export function bindRoomTranscript(paseo: PluginHandlerContext["paseo"]) {
  setRoomTranscriptWriter(async (agentId, { id, author, text }) => {
    // Display-only plugin items never submit guest text as a user message.
    await paseo.agents.ref(agentId).timeline.append({
      type: "plugin",
      id,
      ...roomMessage,
      data: { author, text },
    });
  });
}

// Only the private notes tool requests a page. Keep People only cards in the
// human timeline and never return native messages, tool output or plugin IDs.
export async function recentRoomQuotes(
  agentId: string,
  timeline: PaseoAgentTimelineHandle,
) {
  if (!timeline?.refetch) return [];
  const page = await timeline
    .refetch({ direction: "tail", limit: 80, projection: "projected" })
    .catch(() => undefined);
  if (
    !page ||
    page.error ||
    page.agentId !== agentId ||
    (page.agent && page.agent.id !== agentId)
  )
    return [];
  const quotes: { author: string; text: string }[] = [];
  let remaining = ROOM_NOTE_LENGTH;
  for (const { item } of page.entries.slice(-80).reverse()) {
    if (
      item.type !== "plugin" ||
      item.pluginId !== "paseo-rooms" ||
      item.kind !== roomMessage.kind ||
      item.version !== roomMessage.version ||
      !/^rooms-[a-f0-9]{24}-(?!people-).+-\d+$/u.test(item.id)
    )
      continue;
    const data = roomMessageData.safeParse(item.data);
    if (!data.success) continue;
    const { author, text } = data.data;
    if (!author.trim() || author.length > 256 || !text.trim()) continue;
    remaining -= author.length;
    if (remaining <= 1) break;
    quotes.push({
      author,
      text:
        text.length <= remaining
          ? text
          : text.slice(0, remaining - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…",
    });
    remaining -= text.length;
    if (remaining <= 0 || quotes.length === 16) break;
  }
  return quotes.reverse();
}
