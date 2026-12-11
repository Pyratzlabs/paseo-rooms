import React, { useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery, useMutation } from "@tanstack/react-query";
import { View } from "react-native";
import { hostedAgentsRpc, manageHostedAgentRpc } from "./consultation.shared";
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
}: {
  colors: Colors;
  token: string;
  hostId: string;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [question, setQuestion] = useState("");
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
    onSuccess: () => {
      setQuestion("");
      setTarget("");
      void roster.refetch();
    },
  });
  return (
    <View style={{ gap: 8 }}>
      <Action
        colors={colors}
        label={open ? "Hide room agents" : "Manage room agents"}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <>
          {roster.isPending && (
            <Detail colors={colors}>Loading room agents…</Detail>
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
                  ? "Connected"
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
                    disabled={!question.trim() || action.isPending}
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
