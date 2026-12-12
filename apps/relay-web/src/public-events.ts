import { ROOM_NOTES_TOOL } from "../shared/private-room-note.js";
import {
  HOST_ROSTER_TOOL,
  ROOM_CONNECTOR_TOOLS,
} from "../shared/room-connector-tools.js";
import { projectRoomQuestion } from "./questions.js";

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

/** Paseo can include raw questions and answers in tool details and metadata. */
export function publicTimelineItem(item: unknown): unknown {
  if (!item || typeof item !== "object") return item;
  const message = item as { type?: unknown; text?: unknown };
  // Keep the factual query visible without exposing response formatting
  // instructions or the short-lived correlation label in the shared UI.
  if (
    message.type === "user_message" &&
    typeof message.text === "string" &&
    message.text.startsWith("[Room consultation]\n")
  ) {
    const [label, topic, format] = message.text.split("\n");
    if (
      topic &&
      format?.startsWith(
        "Use existing context only. No tools or changes. Reply with [Room ",
      )
    )
      return { ...item, text: label + "\n" + topic };
  }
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
