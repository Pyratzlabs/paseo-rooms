import { RoomAttentionFooter } from "./attention.client";
import type { PluginCleanup } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { BringAgentScreen } from "./consultation-screen.client";
import { SharePanel } from "./main.client";
import { registerRoomTranscript } from "./room-transcript.client";

export default function contribute(plugin: PluginClientContext): PluginCleanup {
  registerRoomTranscript(plugin);
  plugin.addAgentPanel({
    id: "share-session",
    title: "Share session",
    icon: "Share2",
    Component: SharePanel,
  });
  plugin.addCommandCenterItem({
    id: "share-session",
    title: "Share session",
    icon: "Share2",
    keywords: ["share", "room", "link", "collaborate"],
    context: "agent",
    onSelect({ openPanel }) {
      openPanel("share-session");
    },
  });
  plugin.addScreen({
    id: "bring-room-agent",
    title: "Bring my agent",
    Component: BringAgentScreen,
  });
  plugin.addCommandCenterItem({
    id: "bring-room-agent",
    title: "Bring my agent",
    icon: "Users",
    context: "global",
    keywords: ["room", "agent", "join", "invite"],
    onSelect({ openScreen }) {
      openScreen({ screenId: "bring-room-agent" });
    },
  });
  plugin.addCommandCenterItem({
    id: "bring-workspace-agent",
    title: "Bring an agent from this workspace",
    icon: "Users",
    context: "workspace",
    onSelect({ openScreen, workspace }) {
      openScreen({
        screenId: "bring-room-agent",
        params: { workspaceId: workspace.id },
      });
    },
  });
  plugin.addCommandCenterItem({
    id: "bring-current-agent",
    title: "Bring this session to a room",
    icon: "Users",
    context: "agent",
    onSelect({ openScreen, workspace, agent }) {
      openScreen({
        screenId: "bring-room-agent",
        params: { workspaceId: workspace.id, agentId: agent.id },
      });
    },
  });
  plugin.addChatFooterItem({
    id: "room-attention",
    Component: RoomAttentionFooter,
  });
  // Paseo requires a cleanup callback even when it owns all registrations.
  return () => {};
}
