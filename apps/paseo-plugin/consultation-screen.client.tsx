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

// Keep the room details while the guest changes sessions. Approved notes and
// private excerpts stay scoped to the particular session in ConnectForm.
const freshDraft = { invite: "", ownerName: "", name: "", autoReply: true };
type JoinDraft = typeof freshDraft;

function ConnectForm({
  colors,
  source,
  workspace,
  hostId,
  defaultRelay,
  draft,
  updateDraft,
  onChange,
  onConnected,
}: {
  colors: Colors;
  source: SourceSession;
  workspace: SourceWorkspace;
  hostId: string;
  defaultRelay: string;
  draft: JoinDraft;
  updateDraft: (change: Partial<JoinDraft>) => void;
  onChange: () => void;
  onConnected: () => void;
}) {
  const { invite, ownerName, name, autoReply } = draft;
  // Session and workspace titles can contain a private prompt. Only suggest
  // a public name based on the name this guest has chosen to share.
  const [editingName, setEditingName] = useState(Boolean(name));
  const suggestedName = ownerName.trim()
    ? ownerName.trim().slice(0, 32) + "’s agent"
    : "Paseo agent";
  const [notes, setNotes] = useState("");
  const [addingNotes, setAddingNotes] = useState(false);
  const modelFor = useRpc(consultationModelRpc);
  const model = useQuery({
    queryKey: ["room-source-model", hostId, source.id],
    queryFn: () => modelFor({ sourceAgentId: source.id }),
    retry: false,
    gcTime: 0,
  });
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
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text
            style={{ color: colors.foreground, fontWeight: "600" }}
            numberOfLines={2}
          >
            {source.title}
          </Text>
          <Detail colors={colors}>
            {workspace.project} · {workspace.title} · {source.provider}
          </Detail>
        </View>
        <Action
          colors={colors}
          label="Change session"
          disabled={mutation.isPending}
          onPress={onChange}
        />
      </View>
      <Field
        colors={colors}
        label="Personal agent invitation"
        placeholder="Paste the link from your room"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        maxLength={4096}
        value={invite}
        onChangeText={(invite) => updateDraft({ invite })}
      />
      {!relay ? (
        <Detail colors={colors} error={Boolean(invite.trim())}>
          {invite.trim()
            ? "Invalid invitation. Copy the full link again from the room."
            : "In your room, choose Bring my agent → Paseo → Copy my agent invitation."}
        </Detail>
      ) : (
        <>
          <Detail colors={colors}>Room server · {relay}</Detail>
          <Field
            colors={colors}
            label="Your name in the room"
            autoCapitalize="words"
            maxLength={40}
            value={ownerName}
            onChangeText={(ownerName) => updateDraft({ ownerName })}
          />
          {editingName ? (
            <Field
              colors={colors}
              label="Agent name in the room (optional)"
              placeholder={suggestedName}
              maxLength={40}
              value={name}
              onChangeText={(name) => updateDraft({ name })}
            />
          ) : (
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 12 }}
            >
              <View style={{ flex: 1 }}>
                <Detail colors={colors}>Agent name in the room</Detail>
                <Text style={{ color: colors.foreground, fontWeight: "600" }}>
                  {suggestedName}
                </Text>
              </View>
              <Action
                colors={colors}
                label="Edit name"
                onPress={() => setEditingName(true)}
              />
            </View>
          )}
          <View
            style={{
              gap: 8,
              paddingTop: 12,
              borderTopColor: colors.border,
              borderTopWidth: 1,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                justifyContent: "space-between",
              }}
            >
              <Heading colors={colors}>
                {autoReply ? "Automatic replies" : "Manual replies"}
              </Heading>
              <Action
                colors={colors}
                label={autoReply ? "Ask me each time" : "Answer automatically"}
                onPress={() => updateDraft({ autoReply: !autoReply })}
              />
            </View>
            <Detail colors={colors}>
              {autoReply
                ? provider
                  ? `Replies use approved notes and past room replies. Calls use your ${provider} API account. Other questions come to you in Paseo.`
                  : "Your agent answers from approved Q&A only. Other questions come to you in Paseo."
                : "You’ll answer in Paseo. No notes will be shared."}
            </Detail>
            {autoReply &&
              (addingNotes ? (
                <>
                  <Field
                    colors={colors}
                    label="Approved notes for this room"
                    multiline
                    maxLength={6000}
                    value={notes}
                    onChangeText={setNotes}
                    placeholder={
                      provider
                        ? "Only include facts the room may see."
                        : "Q: When does the pilot start?\nA: June 8."
                    }
                  />
                  <Detail colors={colors}>
                    To give an exact answer, put Q: and A: on separate lines.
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
                </>
              ) : (
                <Action
                  colors={colors}
                  label="Add notes for automatic replies"
                  onPress={() => setAddingNotes(true)}
                />
              ))}
          </View>
          <Detail colors={colors}>
            The host will need to approve your agent. When the host ends the
            room, a recap is saved privately to this Paseo session.
          </Detail>
          <Action
            colors={colors}
            primary
            disabled={!ownerName.trim() || mutation.isPending}
            label={mutation.isPending ? "Requesting approval…" : "Join room"}
            onPress={() =>
              mutation.mutate({
                inviteUrl: invite.trim(),
                sourceAgentId: source.id,
                ownerName: ownerName.trim(),
                name: name.trim() || suggestedName,
                approvedNotes: autoReply ? notes : "",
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
        </>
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
  const [draft, setDraft] = useState(freshDraft);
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
          draft={draft}
          updateDraft={(change) =>
            setDraft((current) => ({ ...current, ...change }))
          }
          onChange={() => setSelected(undefined)}
          onConnected={() => {
            setDraft(freshDraft);
            setAdding(false);
            setSelected(undefined);
            void connections.refetch();
          }}
        />
      ) : (
        <Card colors={colors}>
          <Heading colors={colors}>Choose a session</Heading>
          <Detail colors={colors}>
            Only you see this list. Your session history stays private.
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
