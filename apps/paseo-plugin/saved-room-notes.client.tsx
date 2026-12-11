import React, { useState } from "react";
import { usePaseo } from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import { Text, View } from "react-native";
import {
  Action,
  Detail,
  Card,
  type Colors,
} from "./consultation-controls.client";
import type { SavedRoomNote } from "../relay-web/shared/private-room-note";

export function SavedRoomNotes({
  colors,
  sourceId,
  notes,
}: {
  colors: Colors;
  sourceId: string;
  notes: SavedRoomNote[];
}) {
  const paseo = usePaseo();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: async (noteId: string) => {
      const source = paseo.agents.ref(sourceId);
      if (!notes.some((note) => note.id === noteId))
        throw Error("This note is no longer available.");
      await source.setMetadata({ [noteId]: null });
    },
    onSuccess: () => setConfirm(null),
  });
  return (
    <Card colors={colors}>
      <Action
        colors={colors}
        label={`Saved room notes (${notes.length})`}
        onPress={() => {
          setOpen(!open);
          setConfirm(null);
        }}
      />
      {open &&
        notes.map((note) => (
          <View
            key={note.id}
            style={{
              gap: 6,
              paddingTop: 8,
              borderTopColor: colors.border,
              borderTopWidth: 1,
            }}
          >
            <Detail colors={colors}>
              {new Date(note.savedAt).toLocaleDateString()}
            </Detail>
            <Text selectable style={{ color: colors.foreground }}>
              {note.text}
            </Text>
            {confirm === note.id ? (
              <View style={{ gap: 6 }}>
                <Detail colors={colors}>
                  Remove this saved note from the private session?
                </Detail>
                <View
                  style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}
                >
                  <Action
                    colors={colors}
                    label="Confirm removal"
                    disabled={remove.isPending}
                    onPress={() => remove.mutate(note.id)}
                  />
                  <Action
                    colors={colors}
                    label="Cancel"
                    disabled={remove.isPending}
                    onPress={() => setConfirm(null)}
                  />
                </View>
              </View>
            ) : (
              <Action
                colors={colors}
                label="Remove note…"
                disabled={remove.isPending}
                onPress={() => {
                  remove.reset();
                  setConfirm(note.id);
                }}
              />
            )}
          </View>
        ))}
      {remove.error && (
        <Detail colors={colors} error>
          {remove.error.message}
        </Detail>
      )}
    </Card>
  );
}
