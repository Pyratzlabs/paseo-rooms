import { z } from "zod";
import { MAX_AGENT_ANSWER } from "../../relay-web/shared/room-agents.js";
import type {
  PanelActions,
  PanelState,
  RoomJoin,
  SessionPage,
} from "../panel/server.js";

const text = (limit: number) =>
  z
    .string()
    .max(limit)
    .regex(/\S/u)
    .regex(/^(?![\s\S]*prc1_)/);
const key = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const turn = { id: key, shareKey: key };
const request = z.union([
  z.object({ type: z.literal("state") }).strict(),
  z
    .object({
      type: z.literal("sessions"),
      query: z.union([z.literal(""), text(200)]),
      cursor: text(2048).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("connect"),
      sessionKey: key,
      agentName: text(40).regex(
        /^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u,
      ),
      automatic: z.boolean(),
      returnContext: z.literal(true).optional(),
      consent: z.literal(true),
    })
    .strict(),
  z.object({ type: z.literal("ask"), ...turn }).strict(),
  z
    .object({
      type: z.literal("send"),
      ...turn,
      text: text(MAX_AGENT_ANSWER),
      proposed: text(MAX_AGENT_ANSWER),
    })
    .strict(),
  z.object({ type: z.literal("decline"), ...turn }).strict(),
  z.object({ type: z.literal("automatic"), enabled: z.boolean() }).strict(),
  z.object({ type: z.literal("disconnect") }).strict(),
]);

// Keep this projection explicit. Local panel state can also contain a private
// session title, a native chat code, notes, previous replies and model details.
function current(state: PanelState): PanelState {
  const {
    status,
    agentName,
    agentId,
    pairingCode,
    reconnecting,
    automatic,
    canAutomate,
  } = state;
  if (status === "idle" || status === "disconnected")
    return { status, questions: [] };
  return {
    status,
    agentName,
    agentId,
    ...(status === "pending" && { pairingCode }),
    reconnecting,
    automatic,
    canAutomate,
    questions:
      status !== "approved"
        ? []
        : state.questions
            .filter((q) => q.status === "pending" && q.nativeShareKey)
            .map(
              ({
                id,
                nativeShareKey,
                askedBy,
                text,
                status,
                working,
                proposal,
                liveError,
              }) => ({
                id,
                nativeShareKey,
                askedBy,
                text,
                status,
                working,
                proposal,
                liveError,
              }),
            ),
  };
}

// Only the authenticated, paired owner channel may call this adapter.
// The room and owner come from the validated handoff, never the request.
export function inlinePanel(actions: PanelActions, join: RoomJoin) {
  const { inviteUrl, ownerName } = join;
  if (!actions.state().liveCodex || !actions.sessions)
    throw new Error("Missing session provider.");
  const { relay } = actions.preview(inviteUrl);
  return async (input: unknown): Promise<PanelState | SessionPage> => {
    try {
      const command = request.parse(input);
      const state = actions.state();
      switch (command.type) {
        case "state":
          return current(state);
        case "sessions": {
          if (state.status !== "idle" || !actions.sessions) throw new Error();
          const page = await actions.sessions(command.query, command.cursor);
          if (actions.state().status !== "idle") throw new Error();
          return {
            canReturnContext: true,
            sessions: page.sessions.map(
              ({ key, title, project, updatedAt }) => ({
                key,
                title,
                project,
                updatedAt,
              }),
            ),
            nextCursor: page.nextCursor,
          };
        }
        case "connect":
          if (state.status !== "idle") throw new Error();
          // The selected provider resolves only its own single-use picker keys.
          await actions.connect({
            inviteUrl,
            relay,
            ownerName,
            sessionKey: command.sessionKey,
            agentName: command.agentName.trim(),
            automatic: command.automatic,
            ...(command.returnContext && { returnContext: true }),
          });
          break;
        case "automatic":
          if (state.status !== "approved" || !state.canAutomate)
            throw new Error();
          actions.setAutomatic(command.enabled);
          break;
        case "disconnect":
          await actions.disconnect();
          break;
        case "ask":
        case "send":
        case "decline": {
          const q = state.questions.find((item) => item.id === command.id);
          if (
            state.status !== "approved" ||
            state.reconnecting ||
            q?.status !== "pending" ||
            q.nativeShareKey !== command.shareKey
          )
            throw new Error();
          if (command.type === "decline") await actions.decline(q.id);
          else if (command.type === "ask") {
            if (q.working || q.proposal) throw new Error();
            actions.shareWithChat(command.shareKey);
          } else {
            if (q.working || q.proposal !== command.proposed) throw new Error();
            await actions.release(q.id, command.text.trim(), command.proposed);
          }
          break;
        }
      }
      return current(actions.state());
    } catch {
      // Validation errors and native provider messages can include private input.
      throw new Error("Check the current session or question and try again.");
    }
  };
}
