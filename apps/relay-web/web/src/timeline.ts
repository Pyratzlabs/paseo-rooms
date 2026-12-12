import type { RoomQuestion, StreamEvent, TimelineItem } from "./api.js";
import { isRoomImage, type RoomImage } from "../../shared/room-attachments.js";
import {
  isSourceMessageId,
  type RoomAgentExchange,
  type RoomThread,
} from "../../shared/room-agents.js";

export type DisplayItem = { timestamp?: string } & (
  | {
      id: string;
      kind: "user" | "assistant";
      text: string;
      author?: string;
      messageId?: string;
      images?: RoomImage[];
    }
  | {
      id: string;
      kind: "reasoning" | "activity" | "todo" | "error";
      label: string;
      detail?: string;
      todos?: Array<{ text: string; done: boolean }>;
    }
);

type TimelineRow =
  | { item: DisplayItem; index: number }
  | { thread: RoomThread }
  | { exchange: RoomAgentExchange; showQuestion: boolean };

// Older hosts mixed approvals and unanswerable placeholders into the same
// snapshots and stream as public questions. Exclude them before alerting, too.
export function isRoomQuestion(
  value: RoomQuestion | null | undefined,
): value is RoomQuestion {
  return (
    value?.kind === "question" &&
    value.plan == null &&
    typeof value.id === "string" &&
    !!value.id &&
    Array.isArray(value.prompts) &&
    Array.isArray(value.actions) &&
    Boolean(value.prompts.length) !== Boolean(value.actions.length) &&
    value.prompts.every((p) => Array.isArray(p?.options)) &&
    value.actions.every(
      (action) =>
        typeof action?.id === "string" &&
        action.id !== "implement" &&
        action.id !== "implement_resume",
    )
  );
}

// Older hosts streamed private consultation envelopes alongside the published
// exchange. Show only the released copy, regardless of its wording or layout.
export function visibleHostText(raw: string) {
  return /^\s*\[Room (?:[0-9a-f]{0,12}$|[0-9a-f]{12}\])/.test(raw) ? "" : raw;
}

function matchesAddress(item: DisplayItem, exchange: RoomAgentExchange) {
  if (item.kind !== "assistant" || exchange.askedBy !== "Host agent")
    return false;
  const match = item.text.trim().match(/^@([^@,:\r\n]{1,40})[,:]\s+([^@]+)$/u);
  return (
    !!match &&
    match[1].trim().normalize("NFC").toLowerCase() ===
      exchange.agentName.normalize("NFC").toLowerCase() &&
    match[2] === exchange.question
  );
}

/** Preserve Paseo's order and alert indices. Anchor released answers to their
 * source turn, or order independent questions by their original dispatch time. */
export function withThreads(
  items: DisplayItem[],
  threads: RoomThread[] = [],
  exchanges: RoomAgentExchange[] = [],
) {
  const rows: TimelineRow[] = [];
  const sources = new Map<string, number[]>();
  const linked = new Map<number, RoomAgentExchange>();
  const sorted: Array<
    | { time: number; thread: RoomThread }
    | { time: number; exchange: RoomAgentExchange }
  > = threads.map((thread) => ({ time: Date.parse(thread.timestamp), thread }));
  if (exchanges.some((x) => x.sourceMessageId)) {
    for (const [index, item] of items.entries()) {
      if (item.kind !== "assistant" || !item.messageId) continue;
      const indices = sources.get(item.messageId) ?? [];
      indices.push(index);
      sources.set(item.messageId, indices);
    }
  }
  for (const exchange of exchanges) {
    // Routed turns already appear inside their discussion. Legacy paired
    // consultations retain the dedicated Room agents history.
    if (exchange.discussionId) continue;
    // Providers can reuse message IDs. Confirm the whole addressed question
    // and consume each source at most once.
    const time = exchange.timestamp ? Date.parse(exchange.timestamp) : Infinity;
    const matches = exchange.sourceMessageId
      ? sources
          .get(exchange.sourceMessageId)
          ?.filter(
            (index) =>
              !linked.has(index) && matchesAddress(items[index], exchange),
          )
      : undefined;
    // The same prompt may have been repeated before an agent joined. Prefer
    // the latest matching turn before dispatch, retaining order for undated rows.
    const source =
      matches
        ?.filter((index) => Date.parse(items[index].timestamp ?? "") <= time)
        .at(-1) ?? matches?.[0];
    if (source !== undefined) linked.set(source, exchange);
    else sorted.push({ time, exchange });
  }
  sorted.sort((a, b) => a.time - b.time);
  let next = 0;
  function insertBefore(time: number) {
    while (
      next < sorted.length &&
      (time === Infinity || sorted[next].time < time)
    ) {
      const event = sorted[next++];
      if ("thread" in event) {
        rows.push({ thread: event.thread });
        continue;
      }
      // Without a source ID only suppress an exact, adjacent assistant prompt.
      const previous = rows.at(-1);
      const repeated =
        !event.exchange.sourceMessageId &&
        previous &&
        "item" in previous &&
        matchesAddress(previous.item, event.exchange);
      rows.push({ exchange: event.exchange, showQuestion: !repeated });
    }
  }
  for (const [index, item] of items.entries()) {
    insertBefore(Date.parse(item.timestamp ?? ""));
    rows.push({ item, index });
    const linkedExchange = linked.get(index);
    if (linkedExchange)
      rows.push({ exchange: linkedExchange, showQuestion: false });
  }
  insertBefore(Infinity);
  return rows;
}

/**
 * Appends a live projection, extending the current assistant bubble only when
 * it is another fragment of that same in-progress response.
 */
export function appendLiveItem(
  items: DisplayItem[],
  item: DisplayItem,
  continueAssistant: boolean,
): DisplayItem[] {
  if (item.kind === "user" && item.id.startsWith("user:")) {
    const index = items.findIndex(
      (value) => value.kind === "user" && value.id === item.id,
    );
    if (index >= 0)
      return items.map((value, at) =>
        at === index ? { ...value, ...item } : value,
      );
  }
  const previous = items.at(-1);
  if (
    continueAssistant &&
    item.kind === "assistant" &&
    previous?.kind === "assistant" &&
    (!item.messageId || item.messageId === previous.messageId)
  ) {
    return [
      ...items.slice(0, -1),
      { ...previous, text: previous.text + item.text },
    ];
  }
  return [...items, item];
}

const collaborator = /^\[([^\]\n]{1,40})\]\n([\s\S]*)$/;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function id(index: number, item: TimelineItem): string {
  return `${index}:${item.type}:${text(item.text) || text(item.message) || text(item.name)}`;
}

export function projectTimeline(
  items: Array<{ item: TimelineItem; timestamp?: string }>,
  startIndex = 0,
): DisplayItem[] {
  const output: DisplayItem[] = [];
  // A live projection has just one item and needs no history index.
  const userRows = items.length > 1 ? new Map<string, number>() : undefined;
  let index = startIndex;
  for (const entry of items) {
    const item = entry.item;
    if (!item || typeof item !== "object") continue;
    const key = id(index++, item);
    switch (item.type) {
      case "room_consultation":
        continue;
      case "user_message": {
        const value = text(item.text);
        // Earlier hosts sent the canned subject with this reserved header.
        // It must not be interpreted as a participant's name or a new turn.
        if (value.startsWith("[Room consultation]\n")) continue;
        const match = value.match(collaborator);
        output.push({
          id:
            typeof item.clientMessageId === "string"
              ? `user:${item.clientMessageId}`
              : typeof item.messageId === "string"
                ? `user:${item.messageId}`
                : key,
          kind: "user",
          text: match?.[2] ?? value,
          author: match?.[1] ?? item.hostName ?? "Host",
          ...(Array.isArray(item.roomImages) &&
          item.roomImages.length === 1 &&
          item.roomImages.every(isRoomImage)
            ? { images: item.roomImages }
            : {}),
        });
        break;
      }
      case "assistant_message":
        output.push({
          id: key,
          kind: "assistant",
          text: text(item.text),
          ...(isSourceMessageId(item.messageId) && {
            messageId: item.messageId,
          }),
        });
        break;
      case "reasoning":
        output.push({
          id: key,
          kind: "reasoning",
          label: "Thinking",
          detail: text(item.text),
        });
        break;
      case "tool_call":
        output.push({
          id: key,
          kind: "activity",
          label: `${item.name ?? "Tool"} · ${item.status ?? "working"}`,
        });
        break;
      case "todo":
        output.push({
          id: key,
          kind: "todo",
          label: "Plan",
          todos: (Array.isArray(item.items) ? item.items : []).map(
            (todo: {
              text?: string;
              completed?: boolean;
              status?: string;
            }) => ({
              text: todo.text ?? "Untitled task",
              done: todo.completed === true || todo.status === "completed",
            }),
          ),
        });
        break;
      case "error":
        output.push({
          id: key,
          kind: "error",
          label: item.message ?? "Agent error",
        });
        break;
      default:
        output.push({ id: key, kind: "activity", label: "Agent activity" });
    }
    const row = output[output.length - 1];
    if (entry.timestamp) row.timestamp = entry.timestamp;
    if (userRows && row.kind === "user" && row.id.startsWith("user:")) {
      const previous = userRows.get(row.id);
      if (previous === undefined) userRows.set(row.id, output.length - 1);
      else {
        // A later echo can add image metadata or omit the original timestamp.
        // Merge in place without moving the message or renumbering later IDs.
        output[previous] = { ...output[previous], ...row };
        output.pop();
      }
    }
  }
  return output;
}

/** Returns a small append-only projection suitable for a live socket frame. */
export function projectStream(
  event: StreamEvent,
  position: number,
  timestamp?: string,
): DisplayItem | null {
  if (event.type === "timeline")
    return (
      projectTimeline([{ item: event.item, timestamp }], position)[0] ?? null
    );
  if (event.type === "turn_canceled")
    return {
      id: `stream:${position}`,
      kind: "activity",
      label: "Turn canceled",
    };
  if (event.type === "turn_failed")
    return {
      id: `stream:${position}`,
      kind: "error",
      label: event.error ?? "Turn failed",
    };
  return null;
}
