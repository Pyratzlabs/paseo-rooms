import { useState } from "react";
import { GuestRecapText, guestQuotes } from "../../shared/guest-recap";
import type { RoomAgentCollaboration } from "../../shared/room-agents";
import type { SecureRoomSession } from "./secure-room-client";

type SaveResult = "saved" | "empty" | "failed";
type Progress = "saving" | "empty" | "unavailable" | "writer" | "failed";
type Session = Pick<SecureRoomSession, "saveAgentContext">;

// A sidebar save and a subsequent Save and leave can overlap. Share the
// request until the host has acknowledged delivery or reported a failure.
export function createContextSaver(
  report: (id: string, progress?: Progress) => void,
) {
  const requests = new Map<string, Promise<SaveResult>>();
  return (session: Session, id: string) => {
    const current = requests.get(id);
    if (current) return current;
    report(id, "saving");
    const request = session
      .saveAgentContext(id)
      .then(
        (): SaveResult => {
          report(id);
          return "saved";
        },
        (error: unknown): SaveResult => {
          const code = error instanceof Error ? error.message : "";
          report(
            id,
            code === "context_empty"
              ? "empty"
              : code === "context_unavailable"
                ? "unavailable"
                : code === "context_writer_busy"
                  ? "writer"
                  : "failed",
          );
          return code === "context_empty" ? "empty" : "failed";
        },
      )
      .finally(() => requests.delete(id));
    requests.set(id, request);
    return request;
  };
}

export function contextTargets(
  room: RoomAgentCollaboration | undefined,
  session: Session | null,
  removing: string | null,
  updates: Record<string, Progress | undefined>,
  save: ReturnType<typeof createContextSaver>,
  roomName = "Shared session",
) {
  return (room?.ownedAgents ?? [])
    .filter((agent) => agent.status === "approved" && agent.id !== removing)
    .map(({ id, name, canSaveContext, contextSaved, contextQueued }) => {
      const agent = room?.agents.find((entry) => entry.id === id);
      const online = session && agent && !agent.offline;
      const reported = updates[id];
      const progress =
        reported === "saving"
          ? reported
          : contextQueued
            ? "writer"
            : reported === "writer" && contextQueued === false
              ? undefined
              : reported;
      const saved = !!contextSaved;
      const saving = progress === "saving";
      const failed =
        !saved &&
        (progress === "writer" ||
          progress === "failed" ||
          progress === "unavailable");
      let recap: string | undefined;
      if (failed && canSaveContext && room?.exchanges) {
        const preview = new GuestRecapText(roomName.slice(0, 200));
        preview.add(guestQuotes(room, id));
        recap = preview.text()?.replaceAll("<", "\\u003c");
      }
      let status: string | undefined;
      if (!canSaveContext) status = "This agent doesn’t support saving.";
      else if (saved) status = "Saved for your next prompt.";
      else if (saving) status = "Saving…";
      else if (progress === "writer")
        status =
          "Saved locally. Codex has the chat open. Close it and retry, or copy the recap now.";
      else if (!online) status = "Offline. Reconnect to save.";
      else if (progress === "empty") status = "No discussion to save yet.";
      else if (progress === "unavailable")
        status = "Reconnect your agent and try again.";
      else if (progress === "failed") status = "Couldn’t save. Try again.";
      return {
        id,
        name,
        status,
        supported: !!canSaveContext,
        canAutoSave: !!canSaveContext && !!online,
        saved,
        failed,
        recap,
        saving,
        save:
          canSaveContext && !saved && online
            ? () => save(session, id)
            : undefined,
      };
    });
}

export type ContextTarget = ReturnType<typeof contextTargets>[number];

export async function saveBeforeLeave(targets: ContextTarget[]) {
  const requests = targets.flatMap((agent) =>
    agent.save ? [agent.save()] : [],
  );
  const results = await Promise.all(requests);
  if (!results.length || results.includes("failed")) return null;
  return results.filter((result) => result === "saved").length;
}

export function useAgentContext(
  room: RoomAgentCollaboration | undefined,
  session: Session | null,
  removing: string | null,
  roomName?: string,
) {
  const [updates, setUpdates] = useState<Record<string, Progress | undefined>>(
    {},
  );
  const [save] = useState(() =>
    createContextSaver((id, progress) =>
      setUpdates((previous) => ({ ...previous, [id]: progress })),
    ),
  );
  return contextTargets(room, session, removing, updates, save, roomName);
}
