import React, { useState } from "react";
import {
  usePaseo,
  useRpc,
  type PluginScreenProps,
} from "@getpaseo/plugin/client";
import { useQuery, useMutation } from "@tanstack/react-query";
import { ScrollView, Text, View } from "react-native";
import {
  connectAgentRpc,
  consultationsRpc,
  consultationModelRpc,
} from "./consultation.shared";
import {
  sessionDirectory,
  type SourceSession,
  type SourceWorkspace,
} from "./session-directory";
import { ExcerptPicker } from "./excerpt-picker.client";
import { SessionPicker } from "./consultation-picker.client";
import { ConnectionCard } from "./consultation-view.client";
import {
  Action,
  Detail,
  Card,
  Field,
  Heading,
  type Colors,
} from "./consultation-controls.client";
import { parseAgentInvitation } from "../relay-web/shared/agent-invitation";

function invitationRelay(link: string, defaultRelay: string) {
  try {
    return parseAgentInvitation(link.trim(), defaultRelay).relay;
  } catch {
    return null;
  }
}

function ConnectForm({
  colors,
  source,
  workspace,
  hostId,
  defaultRelay,
  onChange,
  onConnected,
}: {
  colors: Colors;
  source: SourceSession;
  workspace: SourceWorkspace;
  hostId: string;
  defaultRelay: string;
  onChange: () => void;
  onConnected: () => void;
}) {
  const [invite, setInvite] = useState("");
  const [ownerName, setOwnerName] = useState("");
  // Session and workspace titles can contain a private prompt. Only suggest
  // a public name based on the name this guest has chosen to share.
  const [name, setName] = useState("");
  const suggestedName = ownerName.trim()
    ? ownerName.trim().slice(0, 32) + "’s agent"
    : "Paseo agent";
  const [notes, setNotes] = useState("");
  const modelFor = useRpc(consultationModelRpc);
  const model = useQuery({
    queryKey: ["room-source-model", hostId, source.id],
    queryFn: () => modelFor({ sourceAgentId: source.id }),
    retry: false,
    gcTime: 0,
  });
  const [autoReply, setAutoReply] = useState(true);
  const provider = model.data?.provider;
  const connect = useRpc(connectAgentRpc);
  const mutation = useMutation({
    mutationFn: connect,
    onSuccess: onConnected,
    gcTime: 0,
  });
  const relay = invitationRelay(invite, defaultRelay);
  return (
    <Card colors={colors}>
      <Heading colors={colors}>{source.title}</Heading>
      <Detail colors={colors}>
        {workspace.project} · {workspace.title} · {source.provider}
      </Detail>
      <Action
        colors={colors}
        label="Choose a different session"
        disabled={mutation.isPending}
        onPress={onChange}
      />
      <Field
        colors={colors}
        label="Room invitation"
        placeholder="Paste the invitation copied from the room"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={4096}
        value={invite}
        onChangeText={setInvite}
      />
      {Boolean(invite.trim()) &&
        (relay ? (
          <Detail colors={colors}>Connect to relay {relay}</Detail>
        ) : (
          <Detail colors={colors} error>
            Paste the complete encrypted invitation, including the part after #.
          </Detail>
        ))}
      <Field
        colors={colors}
        label="Your name in the room"
        autoCapitalize="words"
        maxLength={40}
        value={ownerName}
        onChangeText={setOwnerName}
      />
      <Field
        colors={colors}
        label="Agent name in the room"
        placeholder={suggestedName}
        maxLength={40}
        value={name}
        onChangeText={setName}
      />
      <Field
        colors={colors}
        label="Approved notes for this room"
        multiline
        maxLength={6000}
        value={notes}
        onChangeText={setNotes}
        placeholder="Write the facts this room agent may use and share."
      />
      <Detail colors={colors}>
        Add a Q: line followed by an A: line for an exact, preapproved answer.
      </Detail>
      <ExcerptPicker
        colors={colors}
        value={notes}
        onChange={setNotes}
        id={source.id}
        hostId={hostId}
        limit={6000}
        label="Add to approved notes"
      />
      <Heading colors={colors}>Replies in this room</Heading>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Action
          colors={colors}
          label="Answer automatically"
          primary={autoReply}
          onPress={() => setAutoReply(true)}
        />
        <Action
          colors={colors}
          label="Ask me each time"
          primary={!autoReply}
          onPress={() => setAutoReply(false)}
        />
      </View>
      <Detail colors={colors}>
        {autoReply
          ? provider
            ? `${provider} can use the notes above to answer addressed questions in this room. Model calls use your configured API account. Questions needing your input appear in your Paseo chat.`
            : "Your agent shares matching Q&A answers automatically. Other questions appear in your Paseo chat."
          : "Addressed questions appear in your own Paseo chat, where you can reply directly."}
      </Detail>
      <Action
        colors={colors}
        primary
        disabled={
          !relay || !ownerName.trim() || mutation.isPending
        }
        label={
          mutation.isPending
            ? "Requesting…"
            : autoReply
              ? "Bring agent with automatic replies"
              : "Bring agent with manual replies"
        }
        onPress={() =>
          mutation.mutate({
            inviteUrl: invite.trim(),
            sourceAgentId: source.id,
            ownerName: ownerName.trim(),
            name: name.trim() || suggestedName,
            approvedNotes: notes,
            autoReply,
            useModel: autoReply && Boolean(provider),
          })
        }
      />
      {mutation.error && (
        <Detail colors={colors} error>
          {mutation.error.message}
        </Detail>
      )}
    </Card>
  );
}

function RoomAgents({ layout, theme, host, params }: PluginScreenProps) {
  const { colors } = theme;
  const paseo = usePaseo();
  const list = useRpc(consultationsRpc);
  const [selected, setSelected] = useState<string | undefined>(params?.agentId);
  const [adding, setAdding] = useState(true);
  const directory = useQuery({
    queryKey: ["room-agent-directory", host.id],
    queryFn: () => sessionDirectory(paseo),
    staleTime: 15000,
    gcTime: 0,
    retry: false,
  });
  const connections = useQuery({
    queryKey: ["room-consultations", host.id],
    queryFn: () => list({}),
    refetchInterval: 3500,
    gcTime: 0,
    retry: false,
  });
  const workspaces = directory.data ?? [];
  const selectedWorkspace = workspaces.find((w) =>
    w.sessions.some((s) => s.id === selected),
  );
  const selectedSession = selectedWorkspace?.sessions.find(
    (s) => s.id === selected,
  );
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      style={{ flex: 1, backgroundColor: colors.surface0 }}
      contentContainerStyle={{
        alignSelf: "center",
        width: "100%",
        maxWidth: 680,
        padding: layout.compact ? 16 : 28,
        gap: 18,
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ fontWeight: "700", fontSize: 24, color: colors.foreground }}
      >
        Bring my agent
      </Text>
      {connections.data?.consultations.map((c) => {
        const w = workspaces.find((w) =>
          w.sessions.some((s) => s.id === c.sourceAgentId),
        );
        const source = w?.sessions.find((s) => s.id === c.sourceAgentId);
        return (
          <ConnectionCard
            key={c.id}
            hostId={host.id}
            colors={colors}
            connection={c}
            sourceTitle={
              source ? `${w!.title} · ${source.title}` : "your private session"
            }
            refresh={() => {
              void connections.refetch();
            }}
          />
        );
      })}
      {connections.error && (
        <Detail colors={colors} error>
          {connections.error.message}
        </Detail>
      )}
      {!adding ? (
        <Action
          colors={colors}
          label="Bring another agent"
          onPress={() => {
            setAdding(true);
            setSelected(undefined);
          }}
        />
      ) : selectedWorkspace && selectedSession ? (
        <ConnectForm
          key={selectedSession.id}
          colors={colors}
          hostId={host.id}
          defaultRelay={connections.data?.defaultRelay ?? ""}
          source={selectedSession}
          workspace={selectedWorkspace}
          onChange={() => setSelected(undefined)}
          onConnected={() => {
            setAdding(false);
            setSelected(undefined);
            void connections.refetch();
          }}
        />
      ) : (
        <Card colors={colors}>
          <Heading colors={colors}>Choose a session</Heading>
          <Detail colors={colors}>
            Your workspace list stays in Paseo. Choose a session to contribute
            context to a separate room conversation.
          </Detail>
          {directory.isLoading ? (
            <Detail colors={colors}>Loading your workspaces…</Detail>
          ) : directory.error ? (
            <>
              <Detail colors={colors} error>
                {directory.error.message}
              </Detail>
              <Action
                colors={colors}
                label="Retry"
                onPress={() => {
                  void directory.refetch();
                }}
              />
            </>
          ) : (
            <SessionPicker
              colors={colors}
              directory={
                params?.workspaceId
                  ? workspaces
                      .slice()
                      .sort(
                        (a, b) =>
                          Number(b.id === params.workspaceId) -
                          Number(a.id === params.workspaceId),
                      )
                  : workspaces
              }
              workspaceId={params?.workspaceId}
              onSelect={(_w, s) => setSelected(s.id)}
            />
          )}
        </Card>
      )}
    </ScrollView>
  );
}
export function BringAgentScreen(props: PluginScreenProps) {
  return (
    <RoomAgents
      key={[
        props.host.id,
        props.params?.agentId,
        props.params?.workspaceId,
      ].join(":")}
      {...props}
    />
  );
}
