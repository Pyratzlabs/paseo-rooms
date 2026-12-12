import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import type { SessionPage } from "../panel/server.js";
import { withCodex, type CodexClient } from "./codex-rpc.js";
import { roomPrompt, type RoomContext } from "./room-prompt.js";
import { codexDelivery, UnconfirmedInjection } from "./codex-delivery.js";
import { hostImage, hostInstructions, type HostImage } from "./host-input.js";

export interface LiveSession {
  title: string;
  saveContext?(
    text: string,
    final?: boolean,
    onDelivered?: () => void,
  ): Promise<void>;
  stopContextRetry?(): void;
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
const busyMessage = "Wait for the selected session to finish.";
const busy = () => new Error(busyMessage);

// Do not expose native IDs, paths, preview text or transcripts to the panel.
// A room peer can never supply a session, a local path, or command arguments.
export function liveCodex(run = withCodex): LiveCodex {
  const keys = new Map<string, { id: string; title: string; cwd: string }>();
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
        keys.set(key, { id: s.id, title, cwd: s.cwd });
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
        ...codexDelivery((text, current) =>
          saveCodexContext(run, selected, text, current),
        ),
        ask: (question, signal, automatic, room) =>
          run(AbortSignal.any([signal, AbortSignal.timeout(180000)]), (c) =>
            draftReply(c, selected.id, question, automatic, room, selected.cwd),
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
  const turn = z
    .object({
      data: z
        .array(z.object({ id: z.string().min(1), status: z.string() }))
        .length(1),
    })
    .parse(result).data[0];
  if (turn.status === "inProgress") throw new ActiveThread();
  if (turn.status !== "completed") throw busy();
  return turn.id;
}

class ActiveThread extends Error {
  constructor() {
    super(busyMessage);
  }
}

// Never trust the picker snapshot for authorization, activity or permissions.
async function checkThread(c: CodexClient, threadId: string, cwd?: string) {
  const { data } = page.parse(
    await c.request("thread/list", {
      ...options,
      includedThreadIds: [threadId],
      limit: 1,
    }),
  );
  const target = data[0];
  if (target?.id !== threadId || (cwd !== undefined && target.cwd !== cwd))
    throw busy();
  if (target.status.type === "active") throw new ActiveThread();
  if (!["notLoaded", "idle"].includes(target.status.type)) throw busy();
  const last = await latest(c, threadId);
  const goal = z
    .object({ goal: z.object({ status: z.string() }).nullable() })
    .parse(await c.request("thread/goal/get", { threadId }));
  if (goal.goal && goal.goal.status !== "complete") throw busy();
  return { last, overrides: await disableServers(c, target.cwd) };
}

async function disableServers(c: CodexClient, cwd: string) {
  const { config } = z
    .object({
      config: z.object({
        mcp_servers: z.record(z.string(), z.unknown().optional()).nullish(),
      }),
    })
    .parse(await c.request("config/read", { cwd, includeLayers: false }));
  const overrides: Record<string, boolean> = { "features.goals": false };
  for (const name of Object.keys(config.mcp_servers ?? {})) {
    if (!/^[a-zA-Z0-9_-]+$/.test(name))
      throw new Error("Unsupported server name.");
    overrides["mcp_servers." + name + ".enabled"] = false;
  }
  return overrides;
}

// Use a short-lived app server without changing the source access policy.
// Only retry a positively identified busy thread, never an uncertain write.
async function saveCodexContext(
  run: typeof withCodex,
  selected: { id: string; cwd: string },
  text: string,
  current: () => boolean,
) {
  const content = [{ type: "output_text", text }];
  const signal = AbortSignal.timeout(13_000);
  const threadId = selected.id;
  for (let attempt = 0; ; ++attempt) {
    try {
      return await run(signal, async (c) => {
        const { last, overrides } = await checkThread(
          c,
          threadId,
          selected.cwd,
        );
        const resumed = await c.request("thread/resume", {
          threadId,
          excludeTurns: true,
          config: overrides,
        });
        z.object({
          thread: z.object({
            id: z.literal(threadId),
            cwd: z.literal(selected.cwd),
            status: z.object({ type: z.literal("idle") }),
            ephemeral: z.literal(false),
            canAcceptDirectInput: z.literal(true),
          }),
        }).parse(resumed);
        if ((await latest(c, threadId)) !== last) throw busy();
        if (!current()) throw new Error("Save cancelled.");
        try {
          z.object({})
            .strict()
            .parse(
              await c.request("thread/inject_items", {
                threadId,
                items: [{ type: "message", role: "assistant", content }],
              }),
            );
        } catch {
          // A dropped reply cannot tell us whether the item was persisted.
          throw new UnconfirmedInjection();
        }
      });
    } catch (error) {
      if (!(error instanceof ActiveThread) || attempt >= 4) throw error;
      await wait(500 * 2 ** attempt, undefined, { signal });
    }
  }
}

// Every room request, including a manual retry from an older client, must
// run in a disposable fork. Review mode controls publication only.
async function forkIdle(c: CodexClient, threadId: string, cwd?: string) {
  const { last, overrides } = await checkThread(c, threadId, cwd);
  const fork = await isolatedThread(c, {
    threadId,
    lastTurnId: last,
    excludeTurns: true,
    config: overrides,
  });
  if ((await latest(c, threadId)) !== last) throw busy();
  return { last, threadId: fork };
}

async function isolatedThread(
  c: CodexClient,
  options: {
    threadId?: string;
    cwd?: string;
    config: object;
    [key: string]: unknown;
  },
) {
  const { threadId, cwd } = options;
  const result = await c.request(threadId ? "thread/fork" : "thread/start", {
    ...options,
    ephemeral: true,
    sandbox: "read-only",
    approvalPolicy: "never",
    approvalsReviewer: "user",
  });
  const { thread } = z
    .object({
      thread: z.object({
        id: z.string().uuid(),
        ephemeral: z.literal(true),
        forkedFromId: threadId ? z.literal(threadId) : z.null().optional(),
        cwd: cwd ? z.literal(cwd) : z.string().optional(),
        path: z.null().optional(),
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
  if (thread.id === threadId) throw busy();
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
  return thread.id;
}

export async function hostCodexReply(
  prompt: string,
  signal: AbortSignal,
  images?: HostImage[],
) {
  signal.throwIfAborted();
  const image = hostImage(images);
  const url = image && "data:" + image.mimeType + ";base64," + image.data;
  const cwd = await mkdtemp(join(await realpath(tmpdir()), "paseo-host-"));
  try {
    return await withCodex(
      AbortSignal.any([signal, AbortSignal.timeout(180000)]),
      async (c) => {
        const threadId = await isolatedThread(c, {
          cwd,
          dynamicTools: [],
          environments: [],
          baseInstructions: hostInstructions,
          developerInstructions: hostInstructions,
          config: {
            ...(await disableServers(c, cwd)),
            project_doc_max_bytes: 0,
            "features.skip_host_skill_discovery": true,
          },
        });
        return reply(c, threadId, prompt, undefined, url);
      },
      cwd,
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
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
  cwd?: string,
) {
  const { last, threadId } = await forkIdle(c, sourceId, cwd);
  const text = roomPrompt(question, automatic, room);
  return reply(c, threadId, text, last);
}

async function reply(
  c: CodexClient,
  threadId: string,
  text: string,
  last?: string,
  imageUrl?: string,
) {
  const clientUserMessageId = randomUUID();
  const started = z.object({ turn }).parse(
    await c.request("turn/start", {
      threadId,
      clientUserMessageId,
      input: [
        { type: "text", text, text_elements: [] },
        ...(imageUrl ? [{ type: "image", url: imageUrl }] : []),
      ],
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
      const prompt = z.object({
        type: z.literal("text"),
        text: z.literal(text),
      });
      const message = imageUrl
        ? z.tuple([
            prompt,
            z.object({ type: z.literal("image"), url: z.literal(imageUrl) }),
          ])
        : z.tuple([prompt]);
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
