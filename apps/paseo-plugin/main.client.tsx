import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type PluginAgentPanelProps,
  useAgent,
  useRpc,
  useTabState,
} from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { UpgradeBanner, useRoomUpdate } from "./update.client";
import React, { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { z } from "zod";
import { SavedRoomNotes } from "./saved-room-notes.client";
import { listSavedRoomNotes } from "../relay-web/shared/private-room-note";
import { HostedAgents } from "./hosted-agents.client";
import {
  CLIENT_ORIGIN_PRESETS,
  DEFAULT_CLIENT_ORIGIN,
  DEFAULT_RELAY_ORIGIN,
  normalizeClientUrl,
  parseClientOriginPreference,
  normalizeRelayOrigin,
  rebaseRoomUrl,
  type ClientOriginChoice,
} from "./client-origin";
import {
  forgetRelayKeyRpc,
  relayStatusRpc,
  listShareSessionsRpc,
  revokeShareSessionRpc,
  ROOM_DESCRIPTION_LIMIT,
  ROOM_TITLE_LIMIT,
  ROOM_NAME_LIMIT,
  hostNameError,
  shareSessionRpc,
} from "./share.shared";

const CLIENT_ORIGIN_PREFERENCE_KEY = "paseo-rooms.client-origin";
const RELAY_PREFERENCE_KEY = "paseo-rooms.relay-origin";
const RELAY_MODE_PREFERENCE_KEY = "paseo-rooms.relay-mode";

function loadClientOriginPreference(): {
  choice: ClientOriginChoice;
  customOrigin: string;
} {
  try {
    return parseClientOriginPreference(
      localStorage.getItem(CLIENT_ORIGIN_PREFERENCE_KEY),
    );
  } catch {
    // Storage is optional in plugin webviews and must never block sharing.
    return parseClientOriginPreference(null);
  }
}

const ThemeSchema = z.object({
  colors: z.object({
    surface0: z.string(),
    surface1: z.string().optional(),
    surface2: z.string().optional(),
    border: z.string().optional(),
    foreground: z.string(),
    foregroundMuted: z.string(),
    accent: z.string(),
    accentForeground: z.string(),
    statusDanger: z.string(),
  }),
});

const InvitationDraft = z.object({
  agentId: z.string(),
  hostName: z.string().max(ROOM_NAME_LIMIT).default(""),
  title: z.string().max(ROOM_TITLE_LIMIT),
  description: z.string().max(ROOM_DESCRIPTION_LIMIT),
  requestedVersion: z.string().max(32).default(""),
});

function CopyLink({ url, color }: { url: string; color: string }) {
  const [status, setStatus] = useState("Copy link");
  return (
    <Pressable
      accessibilityRole="button"
      onPress={async () => {
        try {
          await copyText(url);
          setStatus("Link copied");
        } catch {
          setStatus("Select the link above to copy it");
        }
      }}
      style={{
        alignSelf: "flex-start",
        minHeight: 40,
        justifyContent: "center",
      }}
    >
      <Text
        accessibilityLiveRegion="polite"
        style={{ color, fontSize: 14, fontWeight: "600" }}
      >
        {status}
      </Text>
    </Pressable>
  );
}

export function SharePanel({
  theme,
  tab,
  layout,
  host,
  openScreen,
  workspaceId,
  params: { agentId },
}: PluginAgentPanelProps) {
  const { colors } = ThemeSchema.parse(theme);
  const agent = useAgent(agentId, ({ title, status, metadata }) => ({
    title,
    status,
    metadata,
  }));
  const savedNotes = listSavedRoomNotes(agent?.metadata);
  const callShare = useRpc(shareSessionRpc);
  const listShares = useRpc(listShareSessionsRpc);
  const revokeShare = useRpc(revokeShareSessionRpc);
  const inspectRelay = useRpc(relayStatusRpc);
  const forgetKey = useRpc(forgetRelayKeyRpc);
  const queryClient = useQueryClient();
  const update = useRoomUpdate();
  const sharesQuery = useQuery({
    queryKey: ["share-sessions", agentId],
    queryFn: () => listShares({ agentId }),
  });
  const revokeMutation = useMutation({
    mutationFn: revokeShare,
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: ["share-sessions", agentId],
      }),
  });
  const [confirmingToken, setConfirmingToken] = useState<string | null>(null);
  // Paseo keeps the tab across plugin reloads. Only persist this non-secret
  // draft, never relay keys, generated URLs or room access credentials.
  const emptyDraft = {
    agentId,
    hostName: "",
    title: "",
    description: "",
    requestedVersion: "",
  };
  const [savedDraft, setInvitationDraft] = useTabState(
    tab,
    InvitationDraft,
    emptyDraft,
  );
  const invitationDraft =
    savedDraft.agentId === agentId ? savedDraft : emptyDraft;
  const [{ choice: clientChoice, customOrigin }, setClientOriginPreference] =
    useState(loadClientOriginPreference);
  const [isClientMenuOpen, setClientMenuOpen] = useState(false);
  const [relayOrigin, setRelayOrigin] = useState(() => {
    try {
      return localStorage.getItem(RELAY_PREFERENCE_KEY) ?? DEFAULT_RELAY_ORIGIN;
    } catch {
      return DEFAULT_RELAY_ORIGIN;
    }
  });
  const [relayKey, setRelayKey] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [rememberKey, setRememberKey] = useState(true);
  const [relayMode, setRelayMode] = useState<"auto" | "legacy-key">(() => {
    try {
      return localStorage.getItem(RELAY_MODE_PREFERENCE_KEY) === "legacy-key"
        ? "legacy-key"
        : "auto";
    } catch {
      return "auto";
    }
  });

  const selectedPreset = CLIENT_ORIGIN_PRESETS.find(
    (preset) => preset.id === clientChoice,
  )!;
  const normalizedCustomOrigin = normalizeClientUrl(customOrigin);
  const selectedClientOrigin =
    clientChoice === "custom"
      ? normalizedCustomOrigin
      : clientChoice === "pyratz"
        ? CLIENT_ORIGIN_PRESETS[0].origin
        : DEFAULT_CLIENT_ORIGIN;
  const customOriginError =
    clientChoice === "custom" && customOrigin.trim() && !normalizedCustomOrigin;
  const normalizedRelayOrigin = normalizeRelayOrigin(
    relayOrigin.trim() || DEFAULT_RELAY_ORIGIN,
  );
  const relayOriginError = relayOrigin.trim() && !normalizedRelayOrigin;
  const relaySelection =
    normalizedRelayOrigin === DEFAULT_RELAY_ORIGIN
      ? {}
      : { relayOrigin: normalizedRelayOrigin ?? undefined };
  const statusKey = ["relay-status", normalizedRelayOrigin, relayMode];
  const relayQuery = useQuery({
    queryKey: statusKey,
    queryFn: () => inspectRelay({ ...relaySelection, relayMode }),
    enabled: Boolean(normalizedRelayOrigin),
    retry: false,
    staleTime: 30_000,
  });
  const policy = relayQuery.data;
  const needsKey = policy?.registration === "key" && !policy.hasSavedKey;
  const shareMutation = useMutation({
    mutationFn: callShare,
    onSuccess: (_result, { agentId: sharedAgentId }) => {
      if (agentId === sharedAgentId) setInvitationDraft(emptyDraft);
      setRelayKey("");
      void queryClient.invalidateQueries({
        queryKey: ["share-sessions", sharedAgentId],
      });
      void queryClient.invalidateQueries({ queryKey: ["relay-status"] });
    },
  });
  const forgetMutation = useMutation({
    mutationFn: forgetKey,
    onSuccess: () => {
      setRelayKey("");
      void queryClient.invalidateQueries({ queryKey: ["relay-status"] });
    },
  });
  const error =
    sharesQuery.error ??
    shareMutation.error ??
    revokeMutation.error ??
    forgetMutation.error;

  const updateClientOriginPreference = useCallback(
    (next: { choice: ClientOriginChoice; customOrigin: string }) => {
      setClientOriginPreference(next);
      try {
        localStorage.setItem(
          CLIENT_ORIGIN_PREFERENCE_KEY,
          JSON.stringify(next),
        );
      } catch {
        // The current panel session remains usable if storage is unavailable.
      }
    },
    [],
  );

  const compact = layout?.compact;
  const surface = colors.surface1 ?? colors.surface0;
  const controlSurface = colors.surface2 ?? surface;
  const line = colors.border ?? colors.foregroundMuted;
  const styles = useMemo(
    () => ({
      scroll: { flex: 1, backgroundColor: colors.surface0 },
      screen: {
        width: "100%" as const,
        maxWidth: 620,
        alignSelf: "center" as const,
        padding: compact ? 16 : 28,
        gap: 24,
      },
      section: { gap: 10 },
      heading: { gap: 5 },
      title: {
        color: colors.foreground,
        fontSize: compact ? 23 : 26,
        fontWeight: "700" as const,
        letterSpacing: -0.6,
      },
      label: {
        color: colors.foreground,
        fontSize: 14,
        fontWeight: "600" as const,
      },
      detail: {
        color: colors.foregroundMuted,
        fontSize: 13,
        lineHeight: 19,
      },
      card: {
        gap: 12,
        padding: compact ? 14 : 18,
        borderWidth: 1,
        borderColor: line,
        borderRadius: 14,
        backgroundColor: surface,
      },
      url: {
        color: colors.foreground,
        fontSize: 12,
        lineHeight: 18,
        fontFamily: layout?.platform === "ios" ? "Menlo" : "monospace",
        padding: 10,
        backgroundColor: controlSurface,
        borderRadius: 8,
      },
      primary: {
        alignSelf: "flex-start" as const,
        width: compact ? ("100%" as const) : undefined,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        minHeight: 44,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 10,
        backgroundColor: colors.accent,
      },
      primaryText: {
        color: colors.accentForeground,
        fontSize: 14,
        fontWeight: "600" as const,
        textAlign: "center" as const,
      },
      action: {
        alignSelf: "flex-start" as const,
        justifyContent: "center" as const,
        minHeight: 40,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
      },
      activeAction: { backgroundColor: controlSurface },
      control: {
        justifyContent: "center" as const,
        minHeight: 42,
        padding: 10,
        borderRadius: 8,
        borderColor: line,
        borderWidth: 1,
        backgroundColor: controlSurface,
      },
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        flexWrap: "wrap" as const,
        gap: 6,
      },
      controlRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
      },
      grow: { flex: 1 },
      choices: { gap: 2 },
      choice: {
        justifyContent: "center" as const,
        minHeight: 40,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 8,
      },
      choiceSelected: { backgroundColor: controlSurface },
      choiceText: { color: colors.accent, fontWeight: "600" as const },
      dangerText: {
        color: colors.statusDanger,
        fontSize: 13,
        lineHeight: 19,
      },
      input: {
        color: colors.foreground,
        backgroundColor: controlSurface,
        borderWidth: 1,
        borderColor: line,
        borderRadius: 8,
        minHeight: 42,
        fontSize: 14,
        paddingHorizontal: 10,
        paddingVertical: 8,
      },
      multilineInput: {
        minHeight: 84,
        textAlignVertical: "top" as const,
      },
      disabled: { opacity: 0.5 },
      pressed: { opacity: 0.8 },
    }),
    [colors, compact, controlSurface, layout?.platform, line, surface],
  );

  const fallbackTitle = agent?.title?.trim();
  const hostName = invitationDraft.hostName.trim();
  const nameError = hostNameError(hostName);
  const handleShare = () => {
    if (nameError) return;
    if (!normalizedRelayOrigin || !policy || (needsKey && !relayKey)) return;
    const title = invitationDraft.title.trim();
    const description = invitationDraft.description.trim();
    shareMutation.mutate({
      agentId,
      ...(hostName ? { hostName } : {}),
      ...(title ? { label: title } : {}),
      ...(description ? { description } : {}),
      ...relaySelection,
      relayMode,
      ...(policy.registration === "key" && relayKey
        ? { relayKey, rememberKey: rememberKey && policy.rememberSupported }
        : {}),
    });
  };

  const shareDisabled =
    Boolean(nameError) ||
    update.installing ||
    !normalizedRelayOrigin ||
    !policy ||
    Boolean(needsKey && !relayKey) ||
    shareMutation.isPending ||
    forgetMutation.isPending;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>
          Share session
        </Text>
        <Text numberOfLines={2} style={styles.detail}>
          {agent?.title ?? "Current session"}
        </Text>
      </View>

      <UpgradeBanner
        update={update}
        colors={theme.colors}
        creating={shareMutation.isPending}
        requestedVersion={invitationDraft.requestedVersion}
        rememberVersion={(requestedVersion) =>
          setInvitationDraft({ ...invitationDraft, requestedVersion })
        }
      />
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          openScreen({
            screenId: "bring-room-agent",
            params: { workspaceId, agentId },
          })
        }
        style={styles.action}
      >
        <Text style={styles.choiceText}>Bring this session to a room…</Text>
      </Pressable>
      {savedNotes.length > 0 && (
        <SavedRoomNotes
          key={agentId}
          colors={theme.colors}
          sourceId={agentId}
          notes={savedNotes}
        />
      )}
      <View style={styles.card}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.label}>
            Create an invitation
          </Text>
          <Text style={styles.detail}>
            Anyone with the link can read the conversation, chat and answer
            questions. Only you can approve plans and tool access in Paseo.
          </Text>
        </View>
        <View style={styles.heading}>
          <Text style={styles.label}>Your name (optional)</Text>
          <TextInput
            accessibilityLabel="Your name (optional)"
            editable={!shareMutation.isPending}
            maxLength={ROOM_NAME_LIMIT}
            onChangeText={(hostName) =>
              setInvitationDraft({ ...invitationDraft, hostName })
            }
            placeholder="Host"
            placeholderTextColor={colors.foregroundMuted}
            style={styles.input}
            value={invitationDraft.hostName}
          />
          {nameError ? (
            <Text accessibilityRole="alert" style={styles.dangerText}>
              {nameError}
            </Text>
          ) : null}
        </View>
        <View style={styles.heading}>
          <Text style={styles.label}>Room title (optional)</Text>
          <TextInput
            accessibilityLabel="Room title (optional)"
            editable={!shareMutation.isPending}
            maxLength={ROOM_TITLE_LIMIT}
            onChangeText={(title) =>
              setInvitationDraft({ ...invitationDraft, title })
            }
            placeholder={fallbackTitle || "Shared session"}
            placeholderTextColor={colors.foregroundMuted}
            style={styles.input}
            value={invitationDraft.title}
          />
        </View>
        <View style={styles.heading}>
          <Text style={styles.label}>Room description (optional)</Text>
          <TextInput
            accessibilityLabel="Room description (optional)"
            editable={!shareMutation.isPending}
            maxLength={ROOM_DESCRIPTION_LIMIT}
            multiline
            onChangeText={(description) =>
              setInvitationDraft({ ...invitationDraft, description })
            }
            placeholder="Tell guests what this room is for"
            placeholderTextColor={colors.foregroundMuted}
            style={[styles.input, styles.multilineInput]}
            value={invitationDraft.description}
          />
        </View>
        {relayQuery.isPending && normalizedRelayOrigin ? (
          <Text accessibilityLiveRegion="polite" style={styles.detail}>
            Checking relay access…
          </Text>
        ) : null}
        {relayQuery.error ? (
          <View style={styles.section}>
            <Text accessibilityRole="alert" style={styles.dangerText}>
              Could not discover relay access. Check the address in Advanced
              settings. For an older private relay, select Legacy private relay.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void relayQuery.refetch()}
              style={({ pressed }) => [
                styles.action,
                styles.activeAction,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.label}>Retry relay discovery</Text>
            </Pressable>
          </View>
        ) : null}
        {advanced && policy?.registration === "open" ? (
          <Text style={styles.detail}>
            The public relay requires no registration key.
          </Text>
        ) : null}
        {policy?.registration === "key" && (advanced || needsKey) ? (
          <View style={styles.section}>
            <Text style={styles.detail}>
              {policy.hasSavedKey
                ? "A key for this private relay is available on this machine."
                : "This private relay requires a registration key from its operator."}
            </Text>
            {(!policy.hasSavedKey || advanced) &&
            policy.keySource !== "environment" ? (
              <>
                <TextInput
                  accessibilityLabel="Relay registration key"
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={setRelayKey}
                  placeholder={
                    policy.hasSavedKey
                      ? "Replacement key (optional)"
                      : "Registration key"
                  }
                  placeholderTextColor={colors.foregroundMuted}
                  secureTextEntry
                  style={styles.input}
                  value={relayKey}
                />
                {policy.rememberSupported ? (
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: rememberKey }}
                    onPress={() => setRememberKey(!rememberKey)}
                    style={({ pressed }) => [
                      styles.action,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.label}>
                      {rememberKey ? "☑" : "☐"} Remember key on this machine
                    </Text>
                  </Pressable>
                ) : (
                  <Text style={styles.detail}>
                    Enter the key when creating a link. Secure saving is
                    unavailable on this platform.
                  </Text>
                )}
              </>
            ) : null}
            {advanced && policy.hasSavedKey ? (
              policy.keySource === "environment" ? (
                <Text style={styles.detail}>
                  This key is managed by the machine configuration.
                </Text>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={forgetMutation.isPending || shareMutation.isPending}
                  onPress={() =>
                    forgetMutation.mutate({ relayOrigin: policy.relayOrigin })
                  }
                  style={({ pressed }) => [
                    styles.action,
                    (forgetMutation.isPending || shareMutation.isPending) &&
                      styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.dangerText}>Forget saved key</Text>
                </Pressable>
              )
            ) : null}
          </View>
        ) : null}
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Create a share link for this agent"
            accessibilityState={{
              disabled: shareDisabled,
              busy: shareMutation.isPending,
            }}
            disabled={shareDisabled}
            onPress={handleShare}
            style={({ pressed }) => [
              styles.primary,
              shareDisabled && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.primaryText}>
              {shareMutation.isPending ? "Creating link…" : "Create share link"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Advanced sharing settings"
            accessibilityState={{ expanded: advanced }}
            onPress={() => setAdvanced(!advanced)}
            style={({ pressed }) => [
              styles.action,
              advanced && styles.activeAction,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.label}>
              Advanced settings {advanced ? "▾" : "▸"}
            </Text>
          </Pressable>
        </View>
        {advanced ? (
          <View style={styles.section}>
            <Text style={styles.detail}>Settings affect new links only.</Text>
            <View style={styles.section}>
              <Text style={styles.label}>Open room with</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Choose room client"
                accessibilityState={{ expanded: isClientMenuOpen }}
                onPress={() => setClientMenuOpen((open) => !open)}
                style={({ pressed }) => [
                  styles.control,
                  styles.controlRow,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.label, styles.grow]}>
                  {selectedPreset.label}
                </Text>
                <Text style={styles.detail}>
                  {isClientMenuOpen ? "▴" : "▾"}
                </Text>
              </Pressable>
              {isClientMenuOpen ? (
                <View accessibilityRole="radiogroup" style={styles.choices}>
                  {CLIENT_ORIGIN_PRESETS.map((preset) => (
                    <Pressable
                      key={preset.id}
                      accessibilityRole="radio"
                      accessibilityState={{
                        selected: preset.id === clientChoice,
                      }}
                      accessibilityLabel={`Use ${preset.label} room client`}
                      onPress={() => {
                        updateClientOriginPreference({
                          choice: preset.id,
                          customOrigin,
                        });
                        setClientMenuOpen(false);
                      }}
                      style={({ pressed }) => [
                        styles.choice,
                        preset.id === clientChoice && styles.choiceSelected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.label,
                          preset.id === clientChoice && styles.choiceText,
                        ]}
                      >
                        {preset.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {clientChoice === "custom" ? (
                <>
                  <TextInput
                    accessibilityLabel="Custom room client URL"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    onChangeText={(value) =>
                      updateClientOriginPreference({
                        choice: "custom",
                        customOrigin: value,
                      })
                    }
                    placeholder="https://rooms.example.com"
                    placeholderTextColor={colors.foregroundMuted}
                    style={styles.input}
                    value={customOrigin}
                  />
                  {customOriginError ? (
                    <Text accessibilityRole="alert" style={styles.dangerText}>
                      Enter an HTTPS URL, or an HTTP loopback URL for local
                      testing.
                    </Text>
                  ) : null}
                </>
              ) : null}
            </View>
            <View style={styles.section}>
              <Text style={styles.label}>Relay for new links</Text>
              <TextInput
                accessibilityLabel="Relay endpoint for new rooms"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onChangeText={(value) => {
                  setRelayOrigin(value);
                  setRelayKey("");
                  try {
                    localStorage.setItem(RELAY_PREFERENCE_KEY, value);
                  } catch {
                    // Preference persistence is optional.
                  }
                }}
                placeholder="Default relay (configured on this machine)"
                placeholderTextColor={colors.foregroundMuted}
                style={styles.input}
                value={relayOrigin}
              />
              {relayOriginError ? (
                <Text accessibilityRole="alert" style={styles.dangerText}>
                  Enter a WSS URL, or a WS loopback URL for local testing.
                </Text>
              ) : null}
              <Text style={styles.label}>Relay access</Text>
              <View accessibilityRole="radiogroup" style={styles.choices}>
                {(["auto", "legacy-key"] as const).map((mode) => (
                  <Pressable
                    key={mode}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: relayMode === mode }}
                    onPress={() => {
                      setRelayMode(mode);
                      setRelayKey("");
                      try {
                        localStorage.setItem(RELAY_MODE_PREFERENCE_KEY, mode);
                      } catch {
                        /* Optional preference. */
                      }
                    }}
                    style={({ pressed }) => [
                      styles.choice,
                      relayMode === mode && styles.choiceSelected,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.label,
                        relayMode === mode && styles.choiceText,
                      ]}
                    >
                      {mode === "auto"
                        ? "Automatic discovery"
                        : "Legacy private relay"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <Text style={styles.detail}>
                Choose legacy mode for an older relay that requires a
                registration key.
              </Text>
            </View>
          </View>
        ) : null}
        {shareMutation.data?.startedServer ? (
          <Text accessibilityLiveRegion="polite" style={styles.detail}>
            The local room server started when you created the link.
          </Text>
        ) : null}
        {error ? (
          <Text accessibilityRole="alert" style={styles.dangerText}>
            {error instanceof Error
              ? error.message
              : "The share link operation failed. Please try again."}
          </Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.label}>
          Active links
        </Text>
        {sharesQuery.isLoading ? (
          <Text accessibilityLiveRegion="polite" style={styles.detail}>
            Loading share links…
          </Text>
        ) : null}
        {sharesQuery.data?.rooms.map((room) => {
          const url = selectedClientOrigin
            ? (rebaseRoomUrl(room.url, selectedClientOrigin) ?? room.url)
            : room.url;
          return (
            <View key={room.token} style={styles.card}>
              <Text style={styles.label}>{room.label}</Text>
              {room.hostName ? (
                <Text style={styles.detail}>Hosted by {room.hostName}</Text>
              ) : null}
              {room.description ? (
                <Text style={styles.detail}>{room.description}</Text>
              ) : null}
              {/* Keep the complete URL selectable so guests can receive the invitation. */}
              <Text selectable style={styles.url}>
                {url}
              </Text>
              <CopyLink
                key={selectedClientOrigin ?? "default"}
                url={url}
                color={colors.accent}
              />
              {room.url.includes("#v=2") && (
                <HostedAgents
                  colors={theme.colors}
                  token={room.token}
                  hostId={host.id}
                  canOpenHost={
                    new URLSearchParams(room.url.split("#")[1]).get("relay") ===
                    DEFAULT_RELAY_ORIGIN
                  }
                />
              )}
              {confirmingToken === room.token ? (
                <View style={styles.section}>
                  <Text style={styles.detail}>
                    This ends the room and revokes access for everyone.
                    Connected guest agents that support saving will take their
                    discussion back to their original chats.
                  </Text>
                  <View style={styles.row}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Confirm revoking link for ${room.label}`}
                      disabled={revokeMutation.isPending}
                      onPress={() => {
                        revokeMutation.mutate({ agentId, token: room.token });
                        setConfirmingToken(null);
                      }}
                      style={({ pressed }) => [
                        styles.action,
                        styles.activeAction,
                        revokeMutation.isPending && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.dangerText}>Confirm revoke</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Cancel revoking link for ${room.label}`}
                      disabled={revokeMutation.isPending}
                      onPress={() => setConfirmingToken(null)}
                      style={({ pressed }) => [
                        styles.action,
                        revokeMutation.isPending && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.label}>Cancel</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`End room and revoke link for ${room.label}`}
                  disabled={revokeMutation.isPending}
                  onPress={() => setConfirmingToken(room.token)}
                  style={({ pressed }) => [
                    styles.action,
                    revokeMutation.isPending && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.dangerText}>
                    Revoke link and end room
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
        {sharesQuery.isSuccess && !sharesQuery.data.rooms.length ? (
          <Text style={styles.detail}>No active links yet.</Text>
        ) : null}
      </View>
    </ScrollView>
  );
}
