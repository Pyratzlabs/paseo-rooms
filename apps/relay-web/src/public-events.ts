import { ROOM_NOTES_TOOL } from "../shared/private-room-note.js";
import {
  HOST_ROSTER_TOOL,
  ROOM_CONNECTOR_TOOLS,
} from "../shared/room-connector-tools.js";
import { projectRoomQuestion } from "./questions.js";
import type { TimelineEntry } from "./paseo.js";
import { currentRoomDispatch } from "./conversation-host.js";

const questionTools = new Set([
  "AskUserQuestion",
  "request_user_input",
  "request_user_input_async",
  "ask",
  "ask_user",
  "ask_user_question",
  "question",
]);
const codexAsyncAnswerPrefix = "Answers to your questions:\n\n";

const privateMcpNames = [
  ROOM_NOTES_TOOL,
  HOST_ROSTER_TOOL,
  ...Object.values(ROOM_CONNECTOR_TOOLS),
];
const toolStatuses = new Set(["running", "completed", "failed", "canceled"]);

function privateMcpName(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const name = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/gu, "_");
  return privateMcpNames.find(
    (tool) =>
      name === tool ||
      [".", "_", "/", ":"].some((separator) => name.endsWith(separator + tool)),
  );
}

const consultation = { type: "room_consultation" };
const replyMarker = /^\s*\[Room [0-9a-f]{12}\]/;

function consultationRequest(item: unknown) {
  const message = item as { type?: string; text?: unknown } | null;
  if (message?.type !== "user_message" || typeof message.text !== "string")
    return false;
  return (
    message.text.startsWith("[Room conversation]\n") ||
    (message.text.startsWith("[Room consultation]\n") &&
      message.text.includes(
        "\nUse existing context only. No tools or changes. Reply with [Room ",
      ))
  );
}

type NativeEvent = { type: string; item?: unknown; turnId?: unknown };

// The user echo can precede turn_started, lack a turn ID, or be absent.
// Apply the same boundary to browser projection and native @name dispatch.
// A different user's echo supersedes any tentative (not yet confirmed) match.
export function privateRoomTurns(agentId?: string) {
  const known = new Set<unknown>();
  let current: unknown;
  let started = false;
  let hidden: boolean | undefined;
  return (event: NativeEvent): boolean => {
    const { type, turnId, item } = event;
    const dispatch = agentId ? currentRoomDispatch(agentId) : undefined;
    const confirmed =
      !!(dispatch?.turnId && dispatch.turnId === turnId) || known.has(turnId);
    if (type === "turn_started") {
      const echoed =
        !started && (!current || !turnId || current === turnId)
          ? hidden
          : undefined;
      hidden = confirmed || (echoed ?? !!(dispatch && !dispatch.turnId));
      current = turnId;
      started = true;
    }
    const different = !!(current && turnId && current !== turnId);
    const user = item as
      | { type?: string; messageId?: string; clientMessageId?: string }
      | undefined;
    if (type === "timeline" && user?.type === "user_message") {
      const control =
        consultationRequest(item) ||
        !!(
          dispatch &&
          (dispatch.messageId === user.messageId ||
            dispatch.messageId === user.clientMessageId)
        );
      if (!different || !started) {
        current = turnId ?? current;
        hidden = control;
      }
      const id = turnId ?? current;
      if (control && id) {
        known.add(id);
        if (known.size > 64) known.delete(known.values().next().value);
      }
      return control;
    }
    const privateTurn = confirmed || (!!hidden && !different);
    if (
      (!different &&
        (type === "turn_completed" ||
          type === "turn_failed" ||
          type === "turn_canceled")) ||
      requiresRoomSnapshot(event)
    ) {
      current = undefined;
      hidden = undefined;
      started = false;
    }
    return privateTurn;
  };
}

// A projected history has no lifecycle events. Mask all output belonging
// to a control turn, including unmarked replies and provider tool details.
export function publicRoomHistory(entries: TimelineEntry[]) {
  const turns = new Set(
    entries
      .filter((e) => e.turnId && consultationRequest(e.item))
      .map((e) => e.turnId),
  );
  let hidden = false;
  let current: string | undefined;
  return entries.map(({ item, timestamp, turnId }) => {
    const type = (item as { type?: string } | null)?.type;
    if (type === "user_message") {
      hidden = consultationRequest(item);
      current = turnId;
    }
    const roomOutput =
      type !== "user_message" &&
      (turns.has(turnId) ||
        (hidden && (!current || !turnId || current === turnId)));
    return {
      timestamp,
      item: roomOutput ? consultation : publicTimelineItem(item),
    };
  });
}

/** Paseo can include raw questions and answers in tool details and metadata. */
export function publicTimelineItem(item: unknown): unknown {
  if (!item || typeof item !== "object") return item;
  const message = item as { type?: unknown; text?: unknown };
  // The host's prompt is a protocol message, not a person. Only the validated
  // answer belongs in the discussion, never the unreviewed provider output.
  if (
    consultationRequest(item) ||
    (message.type === "assistant_message" &&
      typeof message.text === "string" &&
      replyMarker.test(message.text))
  )
    return consultation;
  // Paseo 0.20.3 records the Codex async follow-up as unmarked user text.
  if (
    message.type === "user_message" &&
    typeof message.text === "string" &&
    message.text.startsWith(codexAsyncAnswerPrefix)
  )
    return { type: "user_message", text: "Question answered privately." };

  const tool = item as {
    type?: unknown;
    name?: unknown;
    status?: unknown;
    metadata?: { title?: unknown };
    mcp?: { tool?: unknown };
  };
  // Providers represent the same MCP operation as a native name, a qualified
  // wire name, a display title, or a structured MCP identity.
  if (tool.type === "tool_call") {
    const name =
      privateMcpName(tool.mcp?.tool) ??
      privateMcpName(tool.name) ??
      privateMcpName(tool.metadata?.title);
    if (name)
      return {
        type: "tool_call",
        name,
        status:
          typeof tool.status === "string" && toolStatuses.has(tool.status)
            ? tool.status
            : undefined,
      };
  }
  if (
    tool.type !== "tool_call" ||
    typeof tool.name !== "string" ||
    (!questionTools.has(tool.name) &&
      !(
        typeof tool.metadata?.title === "string" &&
        questionTools.has(tool.metadata.title)
      ))
  )
    return item;
  // Every guest can read the shared timeline, including on encrypted channels.
  return {
    type: "tool_call",
    name: tool.name,
    status: typeof tool.status === "string" ? tool.status : undefined,
  };
}

// Subscribe separately for each room. A native reply can arrive in pieces,
// including a split marker. Hold only a possible marker, replay ordinary text
// unchanged, and stop masking at a message or turn boundary.
export function publicRoomStream(agentId?: string) {
  const privateTurn = privateRoomTurns(agentId);
  let pending: unknown[] = [];
  let prefix = "";
  let state: "checking" | "ordinary" | "hidden" = "checking";
  let messageId: unknown;
  let turnId: unknown;
  return (event: NativeEvent) => {
    const item =
      event.type === "timeline"
        ? (event.item as { type?: string; text?: string; messageId?: unknown })
        : undefined;
    const assistant =
      item?.type === "assistant_message" && typeof item.text === "string";
    const frames: unknown[] = [];
    if (privateTurn(event)) {
      if (event.type === "timeline") {
        if (item?.type === "user_message")
          return [{ ...event, item: consultation }];
        return frames;
      }
      if (event.type === "turn_failed" || event.type === "turn_canceled")
        return [{ type: event.type }];
      if (event.type === "permission_requested") return frames;
    }
    if (
      !assistant ||
      (item.messageId && item.messageId !== messageId) ||
      (event.turnId && event.turnId !== turnId)
    ) {
      frames.push(...pending);
      pending = [];
      prefix = "";
      state = "checking";
      messageId = item?.messageId;
      turnId = event.turnId;
    }
    if (assistant) {
      if (state === "hidden") return frames;
      if (state === "ordinary") return [...frames, publicStreamEvent(event)];
      const start = (prefix + item.text).trimStart();
      if (replyMarker.test(start)) {
        state = "hidden";
        pending = [];
        prefix = "";
        return frames;
      }
      if (
        start &&
        ("[Room ".startsWith(start) || /^\[Room [0-9a-f]{0,12}$/.test(start))
      ) {
        // The marker is 19 characters at most, even with one-byte chunks.
        if (start === prefix) return frames;
        prefix = start;
        pending.push(event);
        return frames;
      }
      if (start) state = "ordinary";
      frames.push(...pending);
      pending = [];
      prefix = "";
    }
    frames.push(publicStreamEvent(event));
    return frames;
  };
}

/** The SDK does not backfill history after a gap or another observer's rewind. */
export function requiresRoomSnapshot(event: { type: string }): boolean {
  return ["replacement", "rewind", "subscription_restored", "error"].includes(
    event.type,
  );
}

/** Redact daemon permission internals before WebSocket fan-out to a room URL. */
export function publicStreamEvent(event: unknown): unknown {
  if (!event || typeof event !== "object") return event;
  if ((event as { type?: unknown }).type === "timeline") {
    const item = (event as { item?: unknown }).item;
    return { ...event, item: publicTimelineItem(item) };
  }
  if ((event as { type?: unknown }).type === "permission_resolved") {
    const requestId = (event as { requestId?: unknown }).requestId;
    return {
      type: "permission_resolved",
      requestId: typeof requestId === "string" ? requestId : null,
    };
  }
  if ((event as { type?: unknown }).type !== "permission_requested")
    return event;
  const request = (event as { request?: unknown }).request;
  const kind =
    request && typeof request === "object"
      ? (request as { kind?: unknown }).kind
      : null;
  const question =
    request && typeof request === "object"
      ? projectRoomQuestion(request)
      : null;
  return question
    ? { type: "permission_requested", kind: question.kind, request: question }
    : {
        type: "permission_requested",
        kind: typeof kind === "string" ? kind : "other",
        request: null,
      };
}
