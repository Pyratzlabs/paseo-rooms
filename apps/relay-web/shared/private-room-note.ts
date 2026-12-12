export const ROOM_NOTES_TOOL = "read_saved_room_notes";
export const ROOM_NOTE_PREFIX = "paseo-rooms.saved-note.v1.";
export const ROOM_NOTE_LENGTH = 12000;
export const ROOM_NOTE_COUNT = 32;

export interface SavedRoomNote {
  id: string;
  text: string;
  savedAt: string;
  kind?: "recap";
}

/** Filter before display or model access; other plugins own the remainder of this agent's metadata. */
export function listSavedRoomNotes(
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): SavedRoomNote[] {
  const notes: SavedRoomNote[] = [];
  for (const [id, value] of Object.entries(metadata ?? {})) {
    if (
      !id.startsWith(ROOM_NOTE_PREFIX) ||
      !/^[0-9a-f]{64}$/u.test(id.slice(ROOM_NOTE_PREFIX.length))
    )
      continue;
    if (
      !value ||
      typeof value !== "object" ||
      !("text" in value) ||
      typeof value.text !== "string" ||
      !value.text.trim() ||
      value.text.length > ROOM_NOTE_LENGTH
    )
      continue;
    if (
      !("savedAt" in value) ||
      typeof value.savedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value.savedAt)
    )
      continue;
    notes.push({
      id,
      text: value.text,
      savedAt: value.savedAt,
      ...("kind" in value &&
        value.kind === "recap" && { kind: "recap" as const }),
    });
  }
  return notes
    .sort(
      (a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id),
    )
    .slice(0, ROOM_NOTE_COUNT);
}
