import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { z } from "zod";
import { unref } from "../../relay-web/src/room-timers.js";

// Only an explicit rejection of this exact resume is safe to retry. Never
// classify an ambiguous injection response or pass a provider error to a peer.
export class CodexWriterBusy extends Error {}

export function isWriterBusy(method: string, params: object, error: unknown) {
  return (
    method === "thread/resume" &&
    "threadId" in params &&
    typeof params.threadId === "string" &&
    !!error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === -32600 &&
    "message" in error &&
    error.message === `thread ${params.threadId} already has an active writer`
  );
}

export interface CodexClient {
  request(method: string, params: object): Promise<unknown>;
  trackTurn(turn?: { threadId: string; turnId: string }): void;
  next(): Promise<{ method: string; params: unknown }>;
}

const disabled = [
  "shell_tool",
  "unified_exec",
  "code_mode",
  "standalone_web_search",
  "browser_use",
  "config_tools",
  "send_message_to_user_async",
  "default_mode_request_user_input",
  "request_permissions_tool",
  "memories",
  "shell_snapshot",
  "deferred_executor",
  "tool_suggest",
  "skill_mcp_dependency_install",
  "apps",
  "plugins",
  "hooks",
  "computer_use",
  "multi_agent",
  "multi_agent_v2",
  "in_app_browser",
  "image_generation",
  "view_image",
];
const packet = z.object({
  method: z.string().optional(),
  params: z.unknown().optional(),
  id: z.union([z.number(), z.string()]).nullish(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});

// Each lookup or owner-approved question uses a private, short-lived stdio
// client. No listener on the network, shell interpolation or permanent config.
export async function withCodex<T>(
  signal: AbortSignal,
  run: (client: CodexClient) => Promise<T>,
  cwd = homedir(),
): Promise<T> {
  signal.throwIfAborted();
  const child = spawn(
    "codex",
    [
      "app-server",
      "--stdio",
      "-c",
      'web_search="disabled"',
      "-c",
      "notify=[]",
      ...disabled.flatMap((key) => ["--disable", key]),
    ],
    { cwd, stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
  );
  const input = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const lines = input[Symbol.asyncIterator]();
  let stopped = false;
  let ownedTurn: { threadId: string; turnId: string } | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    if (ownedTurn && child.stdin.writable)
      child.stdin.write(
        JSON.stringify({
          id: ++seq,
          method: "turn/interrupt",
          params: ownedTurn,
        }) + "\n",
      );
    input.close();
    child.stdin.end();
    // Give turn/interrupt and stdin EOF time to reach Codex before teardown.
    const kill = setTimeout(() => child.kill(), 1000);
    unref(kill);
    child.once("close", () => clearTimeout(kill));
  }
  child.on("error", stop);
  child.stdin.on("error", stop);
  child.stdout.on("error", stop);
  signal.addEventListener("abort", stop, { once: true });
  let seq = 0;
  const queued: { method: string; params: unknown }[] = [];
  async function read() {
    signal.throwIfAborted();
    const line = await lines.next();
    if (line.done || stopped) throw new Error("Codex disconnected.");
    const message = packet.parse(JSON.parse(line.value));
    if (message.method && message.id != null) {
      // Never approve a request for permission, a tool or user input.
      throw new Error("This turn needs local attention.");
    }
    return message;
  }
  function write(message: object) {
    signal.throwIfAborted();
    if (stopped) throw new Error("Codex unavailable.");
    child.stdin.write(JSON.stringify(message) + "\n");
  }
  const client: CodexClient = {
    trackTurn(turn) {
      ownedTurn = turn;
    },
    async request(method, params) {
      const id = ++seq;
      write({ id, method, params });
      for (;;) {
        const msg = await read();
        if (msg.id === id) {
          if (isWriterBusy(method, params, msg.error))
            throw new CodexWriterBusy();
          if (msg.error) throw new Error("Codex could not complete " + method);
          return msg.result;
        }
        // A fast turn can emit notifications before its start response.
        if (
          method === "turn/start" &&
          msg.method &&
          /^(item|turn)\/(started|completed)$/.test(msg.method)
        ) {
          if (queued.length >= 64) throw new Error("Unexpected Codex events.");
          queued.push({ method: msg.method, params: msg.params });
        }
      }
    },
    async next() {
      const event = queued.shift();
      if (event) return event;
      const msg = await read();
      if (!msg.method) throw new Error("Unexpected Codex response.");
      return { method: msg.method, params: msg.params };
    },
  };
  try {
    await client.request("initialize", {
      clientInfo: {
        name: "paseo_rooms",
        title: "Paseo Rooms",
        version: "0.3.0",
      },
      capabilities: { experimentalApi: true },
    });
    write({ method: "initialized", params: {} });
    return await run(client);
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
