import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { RoomBridge } from "./bridge.js";
import { createRoomMcp } from "./mcp.js";

async function main() {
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
