import { randomBytes, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { z } from "zod";
import type { SessionPage } from "../panel/server.js";
import { withCodex, type CodexClient } from "./codex-rpc.js";
import { roomPrompt, type RoomContext } from "./room-prompt.js";

export interface LiveSession {
  title: string;
  ask(
    question: string,
    signal: AbortSignal,
    automatic?: boolean,
    room?: RoomContext,
  ): Promise<string>;
}
export interface LiveCodex {
  list(
    query: string,
    cursor: string | undefined,
    signal: AbortSignal,
  ): Promise<SessionPage>;
  select(key: string): LiveSession;
}

const session = z.object({
  id: z.string().uuid(),
  name: z.string().nullish(),
  cwd: z.string(),
  updatedAt: z.number(),
  status: z.object({ type: z.string() }),
});
const page = z.object({
  data: z.array(session),
  nextCursor: z.string().nullish(),
});
const options = {
  currentAccountOnly: true,
  archived: false,
  useStateDbOnly: true,
  sortKey: "updated_at",
  sourceKinds: ["vscode", "cli", "appServer", "exec"],
};
const code = () => randomBytes(18).toString("base64url");
const titleFor = (s: z.infer<typeof session>) =>
  s.name?.trim() || "Untitled session";
const busy = () => new Error("Wait for the selected session to finish.");

// Do not expose native IDs, paths, preview text or transcripts to the panel.
// A room peer can never supply a session, a local path, or command arguments.
export function liveCodex(run = withCodex): LiveCodex {
  const keys = new Map<string, { id: string; title: string }>();
  let bound = false;
  return {
    async list(query, cursor, signal) {
      if (bound) throw busy();
      const result = await run(
        AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        async (c) =>
          page.parse(
            await c.request("thread/list", {
              ...options,
              limit: 30,
              searchTerm: query || undefined,
              cursor,
            }),
          ),
      );
      if (bound) throw busy();
      const sessions = result.data.map((s) => {
        const key = code(),
          title = titleFor(s);
        keys.set(key, { id: s.id, title });
        if (keys.size > 3000) keys.delete(keys.keys().next().value!);
        return { key, title, project: basename(s.cwd), updatedAt: s.updatedAt };
      });
      return { sessions, nextCursor: result.nextCursor ?? undefined };
    },
    select(key) {
      const selected = keys.get(key);
      if (!selected || bound) throw new Error("Choose a local Codex session.");
      bound = true;
      keys.clear();
      return {
        title: selected.title,
        ask: (question, signal, automatic, room) =>
          run(AbortSignal.any([signal, AbortSignal.timeout(180000)]), (c) =>
            draftReply(c, selected.id, question, automatic, room),
          ),
      };
    },
  };
}

async function latest(c: CodexClient, threadId: string) {
  const result = await c.request("thread/turns/list", {
    threadId,
    limit: 1,
    itemsView: "notLoaded",
    sortDirection: "desc",
  });
  return z
    .object({
      data: z
        .array(
          z.object({ id: z.string().min(1), status: z.literal("completed") }),
        )
        .length(1),
    })
    .parse(result).data[0].id;
}

// Never trust the picker snapshot for authorization, activity or permissions.
// A fresh ephemeral fork sees recent context without writing into the private chat.
export async function resumeIdle(
  c: CodexClient,
  threadId: string,
  fork = false,
) {
  const { data } = page.parse(
    await c.request("thread/list", {
      ...options,
      includedThreadIds: [threadId],
      limit: 1,
    }),
  );
  const target = data[0];
  if (
    target?.id !== threadId ||
    !["notLoaded", "idle"].includes(target.status.type)
  )
    throw busy();
  const last = await latest(c, threadId);
  const goal = z
    .object({ goal: z.object({ status: z.string() }).nullable() })
    .parse(await c.request("thread/goal/get", { threadId }));
  if (goal.goal && goal.goal.status !== "complete") throw busy();
  const { config } = z
    .object({
      config: z.object({
        mcp_servers: z.record(z.string(), z.unknown().optional()).nullish(),
      }),
    })
    .parse(
      await c.request("config/read", { cwd: target.cwd, includeLayers: false }),
    );
  const overrides: Record<string, boolean> = { "features.goals": false };
  for (const name of Object.keys(config.mcp_servers ?? {})) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name))
      throw new Error("Unsupported server name.");
    overrides["mcp_servers." + name + ".enabled"] = false;
  }
  const result = await c.request(fork ? "thread/fork" : "thread/resume", {
    threadId,
    ...(fork ? { ephemeral: true, lastTurnId: last } : {}),
    excludeTurns: true,
    sandbox: "read-only",
    approvalPolicy: "never",
    approvalsReviewer: "user",
    config: overrides,
  });
  const { thread } = z
    .object({
      thread: z.object({
        id: fork ? z.string().uuid() : z.literal(threadId),
        ephemeral: fork ? z.literal(true) : z.boolean().optional(),
        forkedFromId: fork ? z.literal(threadId) : z.string().nullish(),
        path: fork ? z.null().optional() : z.string().nullish(),
        status: z.object({ type: z.literal("idle") }),
        canAcceptDirectInput: z.literal(true),
      }),
      sandbox: z.object({
        type: z.literal("readOnly"),
        networkAccess: z.literal(false),
      }),
      approvalPolicy: z.literal("never"),
      approvalsReviewer: z.literal("user"),
    })
    .parse(result);
  if (fork && thread.id === threadId) throw busy();
  z.object({
    data: z.array(z.object({ runtimeStatus: z.literal("disabled") })),
    nextCursor: z.null().optional(),
  }).parse(
    await c.request("mcpServerStatus/list", {
      threadId: thread.id,
      detail: "toolsAndAuthOnly",
      limit: 100,
    }),
  );
  if ((await latest(c, threadId)) !== last) throw busy();
  return { last, threadId: thread.id };
}

const turn = z.object({
  id: z.string().min(1),
  status: z.string(),
  error: z.unknown().optional(),
});
const event = z.object({
  threadId: z.string(),
  turnId: z.string().optional(),
  turn: turn.optional(),
  item: z.unknown().optional(),
});
const item = z.object({
  type: z.string(),
  phase: z.string().nullish(),
  text: z.string().optional(),
  delivery: z.string().nullish(),
  clientId: z.string().nullish(),
  content: z.unknown().optional(),
  moderation: z
    .object({
      moderated: z.boolean(),
      display: z.object({ mode: z.string() }).nullish(),
    })
    .nullish(),
});

export async function draftReply(
  c: CodexClient,
  sourceId: string,
  question: string,
  automatic?: boolean,
  room?: RoomContext,
) {
  const { last, threadId } = await resumeIdle(
    c,
    sourceId,
    automatic !== undefined,
  );
  const clientUserMessageId = randomUUID();
  const text = roomPrompt(question, automatic, room);
  const started = z.object({ turn }).parse(
    await c.request("turn/start", {
      threadId,
      clientUserMessageId,
      input: [{ type: "text", text, text_elements: [] }],
      environments: [],
      approvalPolicy: "never",
      sandboxPolicy: { type: "readOnly", networkAccess: false },
      multiAgentMode: "explicitRequestOnly",
    }),
  ).turn;
  if (started.id === last || started.status !== "inProgress") throw busy();
  let answer = "",
    own = false,
    fresh = false;
  for (;;) {
    const msg = await c.next();
    if (!/^(turn|item)\/(started|completed)$/.test(msg.method)) continue;
    const p = event.parse(msg.params);
    if (p.threadId !== threadId) continue;
    if (p.turn) {
      if (p.turn.id !== started.id) {
        c.trackTurn();
        throw busy();
      }
      if (msg.method === "turn/started") {
        if (fresh || p.turn.status !== "inProgress") throw busy();
        fresh = true;
      }
      if (msg.method === "turn/completed") {
        c.trackTurn();
        if (!own || p.turn.status !== "completed" || p.turn.error || !answer)
          throw new Error("Incomplete reply.");
        return answer;
      }
      continue;
    }
    if (!fresh || p.turnId !== started.id) {
      c.trackTurn();
      throw busy();
    }
    const entry = item.parse(p.item);
    if (entry.type === "userMessage" && own) {
      c.trackTurn();
      throw busy();
    }
    if (
      ![
        "userMessage",
        "agentMessage",
        "reasoning",
        "plan",
        "contextCompaction",
      ].includes(entry.type)
    )
      throw new Error("This question requires tools.");
    if (msg.method !== "item/completed") continue;
    if (entry.type === "userMessage") {
      const message = z
        .array(z.object({ type: z.literal("text"), text: z.literal(text) }))
        .length(1);
      if (
        entry.clientId !== clientUserMessageId ||
        !message.safeParse(entry.content).success
      ) {
        throw busy();
      }
      own = true;
      c.trackTurn({ threadId, turnId: started.id });
    }
    if (entry.type === "agentMessage" && entry.phase === "final_answer") {
      const mode = entry.moderation?.display?.mode;
      if (
        !own ||
        answer ||
        entry.delivery ||
        entry.moderation?.moderated ||
        (mode && mode !== "show")
      )
        throw new Error("Unavailable reply.");
      answer = entry.text?.trim() ?? "";
    }
  }
}
