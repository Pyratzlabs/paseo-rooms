import { roomFacts } from "../../shared/room-context.js";
import { MAX_ROOM_NOTES } from "../../shared/room-brief.js";

export type NotesFile = Pick<FileSystemFileHandle, "getFile" | "name">;
export const pickNotesFile = (
  globalThis as typeof globalThis & {
    showOpenFilePicker?: (options: {
      types: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<NotesFile[]>;
  }
).showOpenFilePicker?.bind(globalThis);

export async function readProjectNotes(source: NotesFile) {
  const file = await source.getFile();
  if (!/\.(?:txt|md)$/i.test(file.name) || file.size > MAX_ROOM_NOTES * 4)
    throw new Error(
      "Choose a plain text or Markdown file under 6,000 characters.",
    );
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    await file.arrayBuffer(),
  );
  if (!roomFacts(text).length)
    throw new Error("Check the selected project notes.");
  return text;
}
