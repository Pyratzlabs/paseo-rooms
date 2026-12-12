import { once } from "node:events";
import { WebSocketServer } from "ws";
import {
  createRoom,
  getSecureRoom,
  keepInvitation,
  publicRoomUrl,
} from "../../src/rooms.js";
import { openSecureRoomSocket, roomAgents } from "../../src/secure-room.js";

// The test kills this process without any shutdown or disconnect handlers.
// The second process can recover only what the first saved to DATA_DIR.
const server = new WebSocketServer({
  host: "127.0.0.1",
  port: Number(process.argv[2]),
});
await once(server, "listening");
const address = server.address();
if (!address || typeof address === "string") throw new Error("no address");
const relayOrigin = "ws://127.0.0.1:" + address.port;
const room = process.argv[3]
  ? getSecureRoom(process.argv[3])
  : createRoom("fixture", "Review", { protectedRoute: true, relayOrigin });
if (!room) throw new Error("missing invite");
keepInvitation(room);
server.on("connection", (ws, req) => {
  void openSecureRoomSocket(
    req.url!,
    {
      send: (data) => ws.send(data),
      close: () => ws.close(),
      onMessage: (fn) => ws.on("message", (raw) => fn(raw.toString())),
      onClose: (fn) => ws.on("close", fn),
    },
    () => true,
    async () => false,
    {
      agentInfo: async () => null,
      fetchFullHistory: async () => [],
      listRoomQuestions: async () => [],
      reply: async () => "Isolated reply",
      subscribeAgent: async () => () => {},
      postToRoom: async () => {
        throw new Error("unexpected private agent input");
      },
    },
  );
});
process.on("disconnect", () => process.exit());
process.on("message", (code: unknown) => {
  const agents = roomAgents(room);
  const pending = agents
    .registrations()
    .find((a) => a.status === "pending" && a.pairingCode === code);
  if (!pending || !agents.approve(pending.id)) throw new Error("missing agent");
  process.send!(pending.id);
});
process.send!(publicRoomUrl(room, "http://127.0.0.1"));
