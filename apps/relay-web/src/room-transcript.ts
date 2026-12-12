import { createHash } from "node:crypto";
import type { RoomAgentCollaboration } from "../shared/room-agents.js";
import type { SecureRoom } from "./rooms.js";

type Entry = { id: string; roomId: string; author: string; text: string };
type Writer = (agentId: string, entry: Entry) => Promise<void>;
let writer: Writer | undefined;
const backlog = new Map<string, { agentId: string; entry: Entry }>();
let writing = false;
let rebound = false;

// Keep the owner's UI independent of the delivery path. Cold sessions may
// reject appends until the next open. IDs make retries idempotent in Paseo.
export function setRoomTranscriptWriter(next?: Writer) {
  writer = next;
  if (next && writing) rebound = true;
  else if (next) void flush();
  else backlog.clear();
}

async function flush() {
  if (writing || !writer) return;
  writing = true;
  const blocked = new Set<string>();
  try {
    for (const [key, job] of backlog) {
      if (!writer) break;
      if (blocked.has(job.agentId)) continue;
      try {
        await writer(job.agentId, job.entry);
        if (backlog.get(key) === job) backlog.delete(key);
      } catch {
        blocked.add(job.agentId);
      }
    }
  } finally {
    writing = false;
    if (rebound) {
      rebound = false;
      void flush();
    }
  }
}

export function recordRoomMessage(
  room: SecureRoom,
  id: string,
  author: string,
  text: string,
) {
  const roomId = createHash("sha256")
    .update(room.token)
    .digest("hex")
    .slice(0, 24);
  // Never persist an invitation, its secrets or an executable user turn.
  let part = 0;
  while (text.length) {
    let count = text.length;
    while (Buffer.byteLength(JSON.stringify(text.slice(0, count))) > 60 * 1024)
      count = Math.floor(count / 2);
    if (count < text.length && /[\uD800-\uDBFF]$/.test(text.slice(0, count)))
      --count;
    const key = "rooms-" + roomId + "-" + id + "-" + part++;
    backlog.set(key, {
      agentId: room.agentId,
      entry: { id: key, roomId, author, text: text.slice(0, count) },
    });
    if (backlog.size > 256) backlog.delete(backlog.keys().next().value!);
    text = text.slice(count);
  }
  void flush();
}

// Observe published messages before the bounded room snapshot rolls over.
// Private drafts, control messages and owner actions never appear here.
const seen = new WeakMap<SecureRoom, Set<string>>();
export function recordConversation(
  room: SecureRoom,
  snapshot: RoomAgentCollaboration,
  restored = false,
) {
  const previous = seen.get(room);
  const current = new Set<string>();
  function add(id: string, author: string, text: string) {
    current.add(id);
    if (!restored && !previous?.has(id))
      recordRoomMessage(room, id, author, text);
  }
  for (const thread of snapshot.threads ?? []) {
    if (!thread.hostInitiated)
      add(
        (thread.status === "sent" ? "people-" : "post-") + thread.id,
        thread.author,
        thread.message,
      );
  }
  for (const e of snapshot.exchanges) {
    if (e.hostAnswer) add(e.id + "-host", "Host agent", e.hostAnswer);
    if (e.status === "answered" && e.answer) add(e.id, e.agentName, e.answer);
  }
  seen.set(room, current);
}
