import React, { useState } from "react";
import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { useQuery, useMutation } from "@tanstack/react-query";
import { View } from "react-native";
import {
  hostedAgentsRpc,
  manageHostedAgentRpc,
  openHostRoomRpc,
} from "./consultation.shared";
import {
  Action,
  Detail,
  Field,
  Heading,
  type Colors,
} from "./consultation-controls.client";

export function HostedAgents({
  colors,
  token,
  hostId,
  canOpenHost,
}: {
  colors: Colors;
  token: string;
  hostId: string;
  canOpenHost: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [question, setQuestion] = useState("");
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const launch = useRpc(openHostRoomRpc);
  async function openHost() {
    setOpening(true);
    setFailed(false);
    try {
      // Avoid caching the private launch URL in the shared room list, mutation
      // results or clipboard. The admin token stays on the local server.
      const { url } = await launch({ token });
      await openExternalUrl(url);
    } catch {
      setFailed(true);
    } finally {
      setOpening(false);
    }
  }
  const list = useRpc(hostedAgentsRpc),
    manage = useRpc(manageHostedAgentRpc);
  const roster = useQuery({
    queryKey: ["hosted-room-agents", hostId, token],
    queryFn: () => list({ token }),
    enabled: open,
    refetchInterval: open ? 4000 : false,
    retry: false,
    gcTime: 0,
  });
  const action = useMutation({
    mutationFn: manage,
    onSuccess: (_, input) => {
      if (input.action === "ask" || input.action === "remove") {
        setQuestion("");
        setTarget("");
      }
      void roster.refetch();
    },
  });
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {canOpenHost && (
          <Action
            colors={colors}
            label={opening ? "Opening…" : "Open as host"}
            primary
            disabled={opening}
            onPress={() => void openHost()}
          />
        )}
        <Action
          colors={colors}
          label={open ? "Hide room agents" : "Manage room agents"}
          onPress={() => setOpen(!open)}
        />
      </View>
      {failed && (
        <Detail colors={colors} error>
          Couldn’t open the room. You can still approve requests in Manage room
          agents.
        </Detail>
      )}
      {open && (
        <>
          {roster.isPending && (
            <Detail colors={colors}>Loading room agents…</Detail>
          )}
          {roster.data && (
            <>
              <Action
                colors={colors}
                label={
                  roster.data.paused ? "Resume room agents" : "Pause all agents"
                }
                disabled={action.isPending}
                onPress={() =>
                  action.mutate({
                    action: roster.data?.paused ? "resume" : "pause",
                    token,
                    id: "all",
                  })
                }
              />
              <Detail colors={colors}>
                {roster.data.paused
                  ? "People can chat. Agents won’t receive new room questions until resumed."
                  : "Pausing stops room discussions and leaves your private Paseo work running."}
              </Detail>
            </>
          )}
          {roster.data?.agents.length === 0 && (
            <Detail colors={colors}>
              Agent requests from your teammates will appear here.
            </Detail>
          )}
          {roster.data?.agents.map((agent) => (
            <View key={agent.id} style={{ gap: 7, paddingVertical: 6 }}>
              <Heading colors={colors}>{agent.name}</Heading>
              <Detail colors={colors}>
                {agent.ownerName} ·{" "}
                {agent.status === "approved"
                  ? agent.paused
                    ? "Paused by owner"
                    : agent.offline
                      ? "Reconnecting"
                      : "Connected"
                  : "Requesting access"}
              </Detail>
              {agent.status === "pending" && (
                <Detail colors={colors}>
                  Confirm the pairing code with your teammate before approving.
                  Their code should be {agent.pairingCode}.
                </Detail>
              )}
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {agent.status === "pending" ? (
                  <Action
                    colors={colors}
                    primary
                    disabled={action.isPending}
                    label="Approve agent"
                    onPress={() =>
                      action.mutate({ action: "approve", token, id: agent.id })
                    }
                  />
                ) : (
                  <Action
                    colors={colors}
                    label="Ask this agent"
                    disabled={agent.paused || roster.data?.paused}
                    onPress={() => {
                      setTarget(agent.id);
                      setQuestion("");
                    }}
                  />
                )}
                <Action
                  colors={colors}
                  disabled={action.isPending}
                  label={
                    agent.status === "pending" ? "Decline" : "Disconnect agent"
                  }
                  onPress={() =>
                    action.mutate({ action: "remove", token, id: agent.id })
                  }
                />
              </View>
              {target === agent.id && agent.status === "approved" && (
                <>
                  <Field
                    colors={colors}
                    label={`Question for ${agent.name}`}
                    multiline
                    maxLength={1024}
                    value={question}
                    onChangeText={setQuestion}
                  />
                  <Action
                    colors={colors}
                    label="Ask in room"
                    primary
                    disabled={
                      !question.trim() ||
                      action.isPending ||
                      agent.paused ||
                      roster.data?.paused
                    }
                    onPress={() =>
                      action.mutate({
                        action: "ask",
                        token,
                        id: agent.id,
                        text: question.trim(),
                      })
                    }
                  />
                </>
              )}
            </View>
          ))}
          {Boolean(roster.data?.threads.length) && (
            <Heading colors={colors}>Recent room messages</Heading>
          )}
          {roster.data?.threads
            .slice()
            .reverse()
            .map((t) => (
              <View key={t.id} style={{ gap: 4, paddingVertical: 5 }}>
                <Heading colors={colors}>{t.author}</Heading>
                <Detail colors={colors}>{t.message}</Detail>
                {t.answer && (
                  <Detail colors={colors}>
                    {t.speaker} · {t.answer}
                  </Detail>
                )}
                {t.status === "pending" && (
                  <Action
                    colors={colors}
                    label="Stop discussion"
                    disabled={action.isPending}
                    onPress={() =>
                      action.mutate({ action: "stop", token, id: t.id })
                    }
                  />
                )}
                {t.status === "closed" && (
                  <Detail colors={colors}>Discussion closed</Detail>
                )}
              </View>
            ))}
          {(roster.error || action.error) && (
            <Detail colors={colors} error>
              {(roster.error || action.error)?.message}
            </Detail>
          )}
        </>
      )}
    </View>
  );
}
