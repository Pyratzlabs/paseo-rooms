import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  matchWorkspaces,
  type SourceWorkspace,
  type SourceSession,
  type WorkspaceMatch,
} from "./session-directory";
import {
  Action,
  Detail,
  Field,
  Heading,
  type Colors,
} from "./consultation-controls.client";

export function SessionPicker({
  colors,
  directory,
  onSelect,
  workspaceId,
}: {
  colors: Colors;
  directory: SourceWorkspace[];
  workspaceId?: string;
  onSelect: (w: SourceWorkspace, s: SourceSession) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(workspaceId);
  const [limit, setLimit] = useState(12);
  const matches = matchWorkspaces(directory, query);
  const visible = matches.slice(0, limit);
  const projects = new Map<string, WorkspaceMatch[]>();
  for (const w of visible)
    projects.set(w.projectId, [...(projects.get(w.projectId) ?? []), w]);
  return (
    <View style={{ gap: 10 }}>
      <Field
        colors={colors}
        label="Find a workspace or session"
        placeholder="Search title, project, branch or review number"
        autoCapitalize="none"
        autoCorrect={false}
        value={query}
        onChangeText={(value) => {
          setQuery(value);
          setLimit(12);
        }}
      />
      {[...projects].map(([id, rows]) => (
        <View key={id} style={{ gap: 3 }}>
          <Heading colors={colors}>{rows[0].project}</Heading>
          {rows.map((w) => (
            <View key={w.id}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{
                  expanded:
                    w.id === expanded || Boolean(w.matchingSessions?.length),
                }}
                onPress={() =>
                  w.sessions.length === 1
                    ? onSelect(w, w.sessions[0])
                    : setExpanded(w.id === expanded ? undefined : w.id)
                }
                style={({ pressed }) => ({
                  paddingVertical: 8,
                  paddingHorizontal: 8,
                  borderRadius: 7,
                  backgroundColor:
                    pressed || w.id === expanded
                      ? colors.surface2
                      : colors.surface1,
                })}
              >
                <Text style={{ color: colors.foreground, fontWeight: "600" }}>
                  {w.title}
                </Text>
                <Detail colors={colors}>
                  {[
                    w.review,
                    w.branch,
                    `${w.sessions.length} session${w.sessions.length === 1 ? "" : "s"}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Detail>
              </Pressable>
              {(expanded === w.id || Boolean(w.matchingSessions?.length)) &&
                (expanded === w.id
                  ? w.sessions
                  : (w.matchingSessions ?? [])
                ).map((s) => (
                  <Pressable
                    key={s.id}
                    accessibilityRole="button"
                    onPress={() => onSelect(w, s)}
                    style={({ pressed }) => ({
                      minHeight: 40,
                      marginLeft: 18,
                      padding: 8,
                      backgroundColor: pressed
                        ? colors.surface2
                        : colors.surface1,
                    })}
                  >
                    <Text style={{ color: colors.foreground }}>{s.title}</Text>
                    <Detail colors={colors}>{s.provider}</Detail>
                  </Pressable>
                ))}
            </View>
          ))}
        </View>
      ))}
      {!matches.length && (
        <Detail colors={colors}>
          {query
            ? "No matching workspaces or sessions."
            : "There are no sessions available on this host."}
        </Detail>
      )}
      {matches.length > visible.length && (
        <Action
          colors={colors}
          label={`Show more (${matches.length - visible.length})`}
          onPress={() => setLimit((n) => n + 20)}
        />
      )}
    </View>
  );
}
