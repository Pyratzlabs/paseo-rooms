import React from "react";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { roomMessage, roomMessageData } from "./room-transcript.shared";

export function registerRoomTranscript(plugin: PluginClientContext) {
  plugin.addTimelineRenderer({
    ...roomMessage,
    schema: roomMessageData,
    Component({ item, theme: { colors } }) {
      return (
        <View
          style={{
            borderLeftWidth: 3,
            borderLeftColor: colors.border,
            paddingLeft: 12,
            gap: 4,
          }}
        >
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            Paseo Rooms · {item.data.author}
          </Text>
          <Text selectable style={{ color: colors.foreground }}>
            {item.data.text}
          </Text>
        </View>
      );
    },
  });
}
