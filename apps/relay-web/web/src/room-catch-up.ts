import type { RoomAgentCollaboration } from "../../shared/room-agents.js";
import { isObject, validId } from "../../shared/room-attachments.js";
import { isAcknowledgement } from "../../shared/room-routing.js";
import type { RoomQuestion } from "./api.js";
import { visibleHostText, type DisplayItem } from "./timeline.js";

// Only opaque IDs, delivery states and a time cursor belong in tab storage.
// In particular DisplayItem.id can contain the message body.
export interface ReadingPoint {
  member: string;
  timestamp: number;
  threads: string[];
  replies: string[];
  exchanges: string[];
}
export type CatchUpScope = ReadingPoint | "recent";

/** Reopening a link in a new tab creates a new identity. In a long-lived
 * room offer the recent overview without guessing what this guest has seen. */
export function catchUpScope(
  previous: ReadingPoint | undefined,
  member?: string,
  createdAt?: string,
  now = Date.now(),
): CatchUpScope | undefined {
  if (previous && previous.member === member) return previous;
  if (createdAt && now - Date.parse(createdAt) >= 24 * 60 * 60 * 1000)
    return "recent";
}

export function readingPoint(
  member: string | undefined,
  timestamp: number | null,
  state: RoomAgentCollaboration | undefined,
): ReadingPoint | undefined {
  if (!member || !state) return;
  const threads = state.threads ?? [];
  const conversations = new Set(
    threads.filter((t) => t.conversation).map((t) => t.id),
  );
  return {
    member,
    timestamp: timestamp ?? 0,
    threads: threads.map((t) => t.id),
    replies: threads.filter((t) => t.status !== "pending").map((t) => t.id),
    exchanges: state.exchanges
      .filter((x) => !x.discussionId || conversations.has(x.discussionId))
      .map((x) => x.id + ":" + x.status),
  };
}

export function parseReadingPoint(value: unknown): ReadingPoint | undefined {
  const ids = (v: unknown): v is string[] =>
    Array.isArray(v) && v.length <= 64 && v.every(validId);
  if (
    isObject(value) &&
    validId(value.member) &&
    typeof value.timestamp === "number" &&
    Number.isSafeInteger(value.timestamp) &&
    value.timestamp >= 0 &&
    ids(value.threads) &&
    ids(value.replies) &&
    Array.isArray(value.exchanges) &&
    value.exchanges.length <= 32 &&
    value.exchanges.every(
      (x) =>
        typeof x === "string" &&
        /^[\w-]{16,64}:(answered|pending|closed)$/.test(x),
    )
  )
    return {
      member: value.member,
      timestamp: value.timestamp,
      threads: value.threads,
      replies: value.replies,
      exchanges: value.exchanges,
    };
}

export type Source = {
  attribute:
    | "message-index"
    | "question-id"
    | "thread-id"
    | "thread-reply"
    | "chat-exchange-id";
  id: string;
};
type Highlight = {
  author: string;
  text: string;
  source: Source;
  time: number;
};
export type Highlights = Record<
  "decisions" | "progress" | "pending",
  Highlight[]
>;

const decision =
  /^(?:(?:final )?(?:decision|decided|approved|agreed|resolved)\s*[:–—-]|(?:we|i|the team) (?:have |has )?(?:decided|approved|agreed|chose)\b)/i;
const needsHost =
  /(?:The answers differ\. Can the host confirm which applies\?|The agents couldn’t resolve this question\. The host can help\.)$/;

// Quote recent shared messages. Only explicit decision language and known
// pending requests earn those labels. A question mark alone is not evidence
// that a question was left unanswered.
export function roomHighlights(
  items: DisplayItem[],
  state: RoomAgentCollaboration,
  questions: RoomQuestion[],
  since?: ReadingPoint,
): Highlights {
  const result: Highlights = { decisions: [], progress: [], pending: [] };
  function add(
    author: string,
    raw: string,
    source: Source,
    timestamp?: string,
    pending = false,
  ) {
    const text = raw.trim().replace(/\s+/gu, " ");
    if (!text || (!pending && isAcknowledgement(text))) return;
    const category = pending
      ? "pending"
      : decision.test(text.replace(/^[*#\s]+/, "")) && !/[?？]/u.test(text)
        ? "decisions"
        : "progress";
    result[category].push({
      author,
      text: text.length > 180 ? text.slice(0, 179) + "…" : text,
      source,
      time: Date.parse(timestamp ?? "") || 0,
    });
  }

  for (const [index, item] of items.entries()) {
    if (item.kind !== "user" && item.kind !== "assistant") continue;
    if (since && !(Date.parse(item.timestamp ?? "") > since.timestamp))
      continue;
    add(
      item.kind === "user" ? (item.author ?? "Host") : "Host agent",
      item.kind === "assistant" ? visibleHostText(item.text) : item.text,
      { attribute: "message-index", id: String(index) },
      item.timestamp,
    );
  }
  for (const thread of state.threads ?? []) {
    const source = { attribute: "thread-id", id: thread.id } as const;
    if (thread.conversation) {
      if (!thread.hostInitiated && !since?.threads.includes(thread.id))
        add(
          thread.author,
          thread.message,
          source,
          thread.timestamp,
          thread.status === "pending",
        );
      const replies = state.exchanges.filter(
        (turn) => turn.discussionId === thread.id && turn.answer,
      );
      for (const turn of replies) {
        if (
          !turn.answer ||
          since?.exchanges.includes(turn.id + ":" + turn.status)
        )
          continue;
        add(
          turn.agentName,
          turn.answer,
          { attribute: "chat-exchange-id", id: turn.id },
          turn.timestamp ?? thread.timestamp,
        );
      }
      // Older exchanges can be trimmed before the final reply on the thread.
      if (
        !replies.length &&
        thread.status === "answered" &&
        thread.answer &&
        !since?.replies.includes(thread.id)
      )
        add(
          thread.speaker ?? "Agent",
          thread.answer,
          { attribute: "thread-reply", id: thread.id },
          thread.timestamp,
        );
      continue;
    }
    if (thread.status === "pending") {
      if (!since?.threads.includes(thread.id))
        add(thread.author, thread.message, source, thread.timestamp, true);
    } else if (thread.answer) {
      const unresolved =
        thread.speaker === "Room summary" && needsHost.test(thread.answer);
      if (!since?.replies.includes(thread.id))
        add(
          unresolved ? thread.author : (thread.speaker ?? "Room summary"),
          unresolved ? thread.message : thread.answer,
          unresolved ? source : { attribute: "thread-reply", id: thread.id },
          thread.timestamp,
          unresolved,
        );
    } else if (
      thread.status === "sent" &&
      !since?.threads.includes(thread.id)
    ) {
      add(thread.author, thread.message, source, thread.timestamp);
    }
  }
  if (state.routing)
    for (const turn of state.exchanges) {
      if (turn.discussionId || turn.status === "closed") continue;
      if (since?.exchanges.includes(turn.id + ":" + turn.status)) continue;
      add(
        turn.answer ? turn.agentName : turn.askedBy,
        turn.answer ?? turn.question,
        { attribute: "chat-exchange-id", id: turn.id },
        turn.timestamp,
        turn.status === "pending",
      );
    }
  for (const question of questions)
    add(
      "Host agent",
      question.title ||
        question.prompts[0]?.question ||
        "Waiting for a response",
      { attribute: "question-id", id: question.id },
      undefined,
      true,
    );
  for (const entries of Object.values(result))
    entries
      .reverse()
      .sort((a, b) => b.time - a.time)
      .splice(5);
  return result;
}
