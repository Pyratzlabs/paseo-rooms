import React, { useState } from "react";
import { View, Text } from "react-native";
import { useMutation } from "@tanstack/react-query";
import {
  useRpc,
  useSubscription,
  type PluginChatFooterItemProps,
} from "@getpaseo/plugin/client";
import {
  attentionAction,
  attentionFeed,
  type AttentionItem,
} from "./attention.shared";
import {
  Action,
  Card,
  Detail,
  Field,
  Heading,
  type Colors,
} from "./consultation-controls.client";

function Notice({
  item,
  agentId,
  colors,
}: {
  item: AttentionItem;
  agentId: string;
  colors: Colors;
}) {
  const [text, setText] = useState("");
  const act = useRpc(attentionAction);
  const request = useMutation({ mutationFn: act, retry: false });
  const reply = (response: Parameters<typeof act>[0]["response"]) =>
    request.mutate({ agentId, id: item.id, response });
  const informational = item.kind === "mention" || item.kind === "result";
  return (
    <Card colors={colors}>
      <Detail colors={colors}>{item.room || "Shared room"}</Detail>
      {item.kind === "admission" ? (
        <>
          <Heading colors={colors}>
            {item.owner} wants to bring {item.agent}
          </Heading>
          <Detail colors={colors}>
            Compare this code with your teammate: {item.code}
          </Detail>
        </>
      ) : (
        <>
          <Heading colors={colors}>
            {item.kind === "mention"
              ? item.from + " mentioned you"
              : item.kind === "result"
                ? "Room response from " + item.from
                : item.from + " needs your answer"}
          </Heading>
          <Text selectable style={{ color: colors.foreground }}>
            {item.text}
          </Text>
          {item.kind === "question" && (
            <Field
              colors={colors}
              label="Answer for the room"
              value={text}
              onChangeText={setText}
              maxLength={3072}
              multiline
            />
          )}
        </>
      )}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {item.kind === "question" && (
          <Action
            colors={colors}
            primary
            disabled={request.isPending || !text.trim()}
            label="Send to room"
            onPress={() => reply({ action: "answer", text: text.trim() })}
          />
        )}
        {item.kind === "admission" && (
          <Action
            colors={colors}
            primary
            disabled={request.isPending}
            label="Approve agent"
            onPress={() => reply({ action: "approve" })}
          />
        )}
        <Action
          colors={colors}
          disabled={request.isPending}
          label={informational ? "Dismiss" : "Decline"}
          onPress={() =>
            reply({ action: informational ? "dismiss" : "decline" })
          }
        />
      </View>
      {request.error && (
        <Detail colors={colors} error>
          {request.error.message}
        </Detail>
      )}
    </Card>
  );
}

function ChatInbox({ agentId, theme }: PluginChatFooterItemProps) {
  const [items, setItems] = useState<AttentionItem[]>([]);
  useSubscription(attentionFeed, { agentId }, (event) => {
    if (event.agentId === agentId) setItems(event.items);
  });
  return items.length ? (
    <View style={{ margin: 12, gap: 8 }}>
      {items.map((item) => (
        <Notice
          key={item.id}
          item={item}
          agentId={agentId}
          colors={theme.colors}
        />
      ))}
    </View>
  ) : null;
}

export function RoomAttentionFooter(props: PluginChatFooterItemProps) {
  return <ChatInbox key={props.host.id + ":" + props.agentId} {...props} />;
}
