import React, { useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { consultationExcerptsRpc } from "./consultation.shared";
import {
  Action,
  Detail,
  Heading,
  type Colors,
} from "./consultation-controls.client";

export function ExcerptPicker({
  colors,
  id,
  hostId,
  value,
  onChange,
  limit,
  label,
}: {
  colors: Colors;
  id: string;
  hostId: string;
  value: string;
  onChange: (value: string) => void;
  limit: number;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const load = useRpc(consultationExcerptsRpc);
  const excerpts = useQuery({
    queryKey: ["private-room-excerpts", hostId, id],
    queryFn: () => load({ sourceAgentId: id }),
    enabled: open,
    gcTime: 0,
    retry: false,
  });
  return (
    <View style={{ gap: 8 }}>
      <Action
        colors={colors}
        label={open ? "Hide private excerpts" : "Use a session excerpt…"}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <View style={{ gap: 6 }}>
          <Heading colors={colors}>Private session excerpts</Heading>
          <Detail colors={colors}>
            Only you can see these excerpts. Select one to insert it in your
            draft.
          </Detail>
          {excerpts.isLoading && (
            <Detail colors={colors}>Loading excerpts…</Detail>
          )}
          {excerpts.error && (
            <Detail colors={colors} error>
              {excerpts.error.message}
            </Detail>
          )}
          {excerpts.data?.excerpts.length === 0 && (
            <Detail colors={colors}>
              No recent text messages are available.
            </Detail>
          )}
          {excerpts.data?.excerpts.map((item, i) => (
            <View
              key={i}
              style={{ padding: 9, backgroundColor: colors.surface0, gap: 5 }}
            >
              <Detail colors={colors}>
                {item.role === "user" ? "You" : "Agent"}
              </Detail>
              <Text
                selectable
                numberOfLines={5}
                style={{ color: colors.foreground }}
              >
                {item.text}
              </Text>
              <Action
                colors={colors}
                label={label}
                disabled={
                  value.length + item.text.length + (value ? 2 : 0) > limit
                }
                onPress={() =>
                  onChange([value, item.text].filter(Boolean).join("\n\n"))
                }
              />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
