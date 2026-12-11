import assert from "node:assert/strict";
import test from "node:test";
import { registerRoomNotes } from "../room-notes.server.ts";
import { ROOM_NOTE_PREFIX } from "../../relay-web/shared/private-room-note.ts";

test("the model sees only the calling agent's explicitly saved notes when it reads them", async () => {
  let hook;
  registerRoomNotes({
    addHook(name, handler) {
      assert.equal(name, "agent.open.before");
      hook = handler;
    },
  });
  assert.equal(
    await hook({ request: { purpose: "history", tools: [] } }),
    undefined,
  );
  const request = await hook({
    request: { purpose: "interactive", tools: [{ name: "existing" }] },
  });
  const tool = request.tools[1];
  assert.deepEqual(
    request.tools.map((t) => t.name),
    ["existing", "read_saved_room_notes", "list_room_agents"],
  );
  assert.equal(tool.input.safeParse({ agentId: "other-agent" }).success, false);
  const calls = [];
  const agentId = "private-agent";
  const metadata = {
    unrelated: "private metadata",
    [ROOM_NOTE_PREFIX + "b".repeat(64)]: {
      text: "A saved decision",
      savedAt: "2026-01-01T00:00:00.000Z",
    },
  };
  const context = {
    agent: { id: agentId },
    paseo: {
      agents: {
        ref(id) {
          calls.push(id);
          return { refresh: async () => ({ agent: { id, metadata } }) };
        },
      },
    },
    signal: new AbortController().signal,
  };
  const first = await tool.execute({}, context);
  assert.deepEqual(calls, [agentId]);
  assert.deepEqual(JSON.parse(first.text).savedRoomNotes, [
    { text: "A saved decision", savedAt: "2026-01-01T00:00:00.000Z" },
  ]);
  metadata[ROOM_NOTE_PREFIX + "c".repeat(64)] = {
    text: "Saved after the tool was attached",
    savedAt: "2026-01-02T00:00:00.000Z",
  };
  assert.equal(
    JSON.parse((await tool.execute({}, context)).text).savedRoomNotes[0].text,
    "Saved after the tool was attached",
  );
  assert.deepEqual(calls, [agentId, agentId]);
});
