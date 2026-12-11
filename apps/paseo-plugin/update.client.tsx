import { useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Action, type Colors } from "./consultation-controls.client";
import { updateRoomsRpc, updateStatusRpc } from "./update.shared";
import current from "./release.json";

export function useRoomUpdate() {
  const status = useRpc(updateStatusRpc);
  const change = useRpc(updateRoomsRpc);
  const query = useQuery({
    queryKey: ["paseo-rooms-update", current.version],
    queryFn: () => status({}),
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) => {
      const current = state.data;
      if (current?.phase === "installing") return 1500;
      if (current?.phase === "failed") return 60_000;
      if (current?.phase === "unavailable") return 5 * 60_000;
      if (current?.release) return 10_000;
      return 60 * 60_000;
    },
  });
  const mutation = useMutation({
    mutationFn: change,
    onSettled: () => {
      void query.refetch();
    },
  });
  const installing = query.data?.phase === "installing" || mutation.isPending;
  return { query, mutation, installing };
}

export function UpgradeBanner({
  update,
  colors,
  creating,
  requestedVersion,
  rememberVersion,
}: {
  update: ReturnType<typeof useRoomUpdate>;
  colors: Colors;
  creating: boolean;
  requestedVersion: string;
  rememberVersion: (version: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { query, mutation, installing } = update;
  const { release, active, phase } = query.data ?? {};
  if (!release) {
    if (requestedVersion === current.version)
      return (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
          Updated to Paseo Rooms {current.version}. Your draft is ready.
        </Text>
      );
    if (phase === "failed")
      return (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger }}>
          The selected release changed. Rooms will check again in a minute.
        </Text>
      );
    return null;
  }
  const restoredAfterFailure =
    mutation.isIdle && phase === "idle" && release.version === requestedVersion;
  const waiting = phase === "waiting";
  return (
    <View
      style={{
        gap: 8,
        padding: 14,
        borderRadius: 12,
        backgroundColor: colors.surface1,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <View style={{ flexGrow: 1, flexShrink: 1 }}>
          <Text
            style={{
              fontWeight: "600",
              color: colors.foreground,
              fontSize: 14,
            }}
            accessibilityLiveRegion="polite"
          >
            {installing
              ? "Updating Paseo Rooms…"
              : waiting
                ? "Upgrade scheduled"
                : `Paseo Rooms ${release.version} available`}
          </Text>
          {!!release.notes && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setExpanded(!expanded)}
              style={{ paddingVertical: 6 }}
            >
              <Text
                style={{
                  color: colors.accent,
                  fontSize: 13,
                  fontWeight: "600",
                }}
              >
                What’s new {expanded ? "▴" : "▾"}
              </Text>
            </Pressable>
          )}
        </View>
        <Action
          colors={colors}
          label={
            installing
              ? "Updating…"
              : waiting
                ? "Cancel upgrade"
                : active
                  ? "Upgrade when idle"
                  : "Upgrade"
          }
          disabled={installing || creating}
          onPress={() => {
            rememberVersion(waiting ? "" : release.version);
            mutation.mutate({
              action: waiting ? "cancel" : "upgrade",
              digest: release.digest,
            });
          }}
        />
      </View>
      {expanded && (
        <Text
          style={{ color: colors.foreground, fontSize: 13, lineHeight: 19 }}
        >
          {release.notes}
        </Text>
      )}
      {waiting && (
        <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
          You can still share. Rooms will update when all live sessions are
          idle.
        </Text>
      )}
      {(phase === "failed" || mutation.isError || restoredAfterFailure) && (
        <Text
          accessibilityRole="alert"
          style={{ color: colors.statusDanger, fontSize: 13 }}
        >
          Still on Paseo Rooms {current.version}. Check your connection and any
          local changes to the plugin, then retry.
        </Text>
      )}
    </View>
  );
}
