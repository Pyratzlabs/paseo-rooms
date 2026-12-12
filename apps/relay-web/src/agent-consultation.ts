import { createHash, randomUUID } from "node:crypto";
import { MAX_AGENT_ANSWER as MAX_ANSWER } from "../shared/room-agents.js";
import {
  listSavedRoomNotes,
  ROOM_NOTE_COUNT,
  ROOM_NOTE_LENGTH,
  ROOM_NOTE_PREFIX,
} from "../shared/private-room-note.js";
import type { PaseoAgentHandle } from "@getpaseo/client";
import { getAgentHandle } from "./paseo.js";

import {
  createRoomResponder,
  modelRoute,
  MAX_ROOM_NOTES,
  type ModelRoute,
} from "./room-responder.js";

export type ConsultationExcerpt = { role: "user" | "assistant"; text: string };

/** This function is for the authenticated local picker only. The room cannot select a source. */
export async function listConsultationExcerpts(
  agentId: string,
): Promise<ConsultationExcerpt[]> {
  const agent = await getAgentHandle(agentId);
  let page = await agent.timeline.refetch({
    direction: "tail",
    limit: 80,
    projection: "projected",
  });
  const excerpts: ConsultationExcerpt[] = [];
  for (let pages = 0; pages < 4; pages++) {
    for (const { item } of [...page.entries].reverse()) {
      if (
        (item.type !== "user_message" && item.type !== "assistant_message") ||
        !item.text.trim()
      )
        continue;
      const text =
        item.text.length <= MAX_ANSWER
          ? item.text
          : `${item.text.slice(0, MAX_ANSWER - 1)}…`;
      excerpts.push({
        role: item.type === "user_message" ? "user" : "assistant",
        text,
      });
      if (excerpts.length === 24) return excerpts;
    }
    if (!page.hasOlder || !page.startCursor || pages === 3) break;
    page = await agent.timeline.refetch({
      direction: "before",
      cursor: page.startCursor,
      limit: 80,
      projection: "projected",
    });
  }
  return excerpts;
}

// A manual selection is immutable. A recap has one replaceable slot for
// this source session and the room pinned by the locally accepted invitation.
type NoteTarget = string | { routeId: string; hostPublicKey: string };
const pendingNoteWrites = new Map<string, Promise<void>>();

async function persistNote(
  source: PaseoAgentHandle,
  text: string,
  target: NoteTarget,
): Promise<void> {
  const recap = typeof target !== "string";
  const operationId = recap
    ? JSON.stringify(["room-recap-v1", target.routeId, target.hostPublicKey])
    : target;
  const key =
    ROOM_NOTE_PREFIX + createHash("sha256").update(operationId).digest("hex");
  const snapshot = (await source.refresh())?.agent;
  if (!snapshot || snapshot.id !== source.id || snapshot.archivedAt)
    throw new Error("This Paseo session is unavailable.");
  const notes = listSavedRoomNotes(snapshot.metadata);
  const previous = notes.find((note) => note.id === key);
  if (previous?.text === text) return;
  if (previous && (!recap || previous.kind !== "recap"))
    throw new Error("This note was already saved with different text.");
  const others = notes.filter((note) => note.id !== key);
  if (
    others.length >= ROOM_NOTE_COUNT ||
    others.reduce(
      (total, note) => total + Buffer.byteLength(note.text),
      Buffer.byteLength(text),
    ) >
      48 * 1024
  ) {
    throw new Error("This session's room notes are full.");
  }
  // Only update this note. Neither credentials nor routing identifiers enter metadata.
  await source.setMetadata({
    [key]: {
      text,
      savedAt: new Date().toISOString(),
      ...(recap && { kind: "recap" }),
    },
  });
}

async function saveNote(
  source: PaseoAgentHandle,
  text: string,
  target: NoteTarget,
): Promise<void> {
  if (
    !text.trim() ||
    text.length > ROOM_NOTE_LENGTH ||
    (typeof target === "string" && (!target || target.length > 512))
  )
    throw new Error("Select a room message to save.");
  const previous = pendingNoteWrites.get(source.id) ?? Promise.resolve();
  const queued = previous
    .catch(() => {})
    .then(() => persistNote(source, text, target));
  pendingNoteWrites.set(source.id, queued);
  try {
    await queued;
  } finally {
    if (pendingNoteWrites.get(source.id) === queued)
      pendingNoteWrites.delete(source.id);
  }
}

export async function consultationModelForSource(
  sourceAgentId: string,
): Promise<ModelRoute["provider"] | null> {
  const source = await getAgentHandle(sourceAgentId);
  const snapshot = (await source.refresh())?.agent;
  if (!snapshot || snapshot.id !== sourceAgentId || snapshot.archivedAt)
    return null;
  return (
    modelRoute(snapshot.provider, snapshot.model, process.env)?.provider ?? null
  );
}

export type ConsultationEngine = Awaited<
  ReturnType<typeof createConsultationEngine>
>;
export async function createConsultationEngine(
  sourceAgentId: string,
  approvedNotes: string,
  useModel = false,
  deps = {
    getAgent: getAgentHandle,
    env: process.env,
    request: fetch,
  },
) {
  if (approvedNotes.length > MAX_ROOM_NOTES)
    throw new Error("Room notes are too long.");
  const source = await deps.getAgent(sourceAgentId);
  const snapshot = (await source.refresh())?.agent;
  if (
    !snapshot ||
    source.id !== sourceAgentId ||
    snapshot.id !== sourceAgentId ||
    snapshot.archivedAt
  )
    throw new Error("This Paseo session is unavailable.");
  const route = useModel
    ? modelRoute(snapshot.provider, snapshot.model, deps.env)
    : null;
  return {
    ...createRoomResponder(approvedNotes, route, deps.request),
    /** Saving is local, survives disconnection and never dispatches a model turn. */
    save(text: string, target: NoteTarget = randomUUID()): Promise<void> {
      return saveNote(source, text, target);
    },
  };
}
