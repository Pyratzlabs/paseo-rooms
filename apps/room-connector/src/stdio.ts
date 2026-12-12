import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { RoomBridge } from "./bridge.js";
import { createRoomMcp } from "./mcp.js";
import { liveCodex } from "./live-codex.js";

import { runInline } from "./inline.js";
import { liveClaude } from "./live-claude.js";
import { promptJoin, readLaunchKey, receiveJoin } from "./join.js";
import type { RoomJoin } from "../panel/server.js";

async function runCodexPanel(join?: RoomJoin) {
  const sessions = join?.provider === "claude" ? liveClaude() : liveCodex();
  const bridge = RoomBridge.forCodex(
    sessions,
    () => {
      // Let the disconnect response finish before closing the local server.
      setTimeout(stop, 1500).unref();
    },
    join,
  );
  function stop() {
    void bridge.close().catch(() => {
      process.exitCode = 1;
    });
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await bridge.start();
  if (!join)
    process.stderr.write(
      "Paseo Rooms opened local Codex controls. Leave this process running. Press Ctrl+C to disconnect.\n",
    );
}

async function main() {
  if (process.argv[2] === "--room") return runInline();
  if (process.argv[2] === "--join") {
    if (!process.stdin.isTTY)
      return runCodexPanel(
        await receiveJoin(await readLaunchKey(process.stdin)),
      );
    const join = await promptJoin(process.stdin, (text) =>
      process.stderr.write(text),
    );
    if (!join) return;
    await runCodexPanel(join);
    process.stderr.write(
      "Choose your session in Agent controls. Keep Terminal open. Press Ctrl+C to disconnect.\n",
    );
    return;
  }
  if (process.argv[2] === "--codex") return runCodexPanel();
  const bridge = new RoomBridge();
  const server = createRoomMcp(bridge);
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: 96 * 1024,
  });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await bridge.close();
    await server.close();
  };
  const terminate = () => {
    void stop().catch(() => {
      process.exitCode = 1;
    });
  };
  process.stdin.once("end", terminate);
  process.stdin.once("close", terminate);
  process.once("SIGINT", terminate);
  process.once("SIGTERM", terminate);
  server.server.onclose = terminate;
  await server.connect(transport);
}

void main().catch(() => {
  // stdout is exclusively the MCP protocol. Never print local URLs or room material.
  process.stderr.write("Paseo Rooms could not start the local connector.\n");
  process.exitCode = 1;
});
