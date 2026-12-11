import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

test("removing one private note requires explicit confirmation and patches only its session key", async () => {
  const require = createRequire(import.meta.url);
  const compiled = await build({
    entryPoints: [
      fileURLToPath(new URL("../saved-room-notes.client.tsx", import.meta.url)),
    ],
    platform: "node",
    bundle: true,
    format: "cjs",
    jsx: "automatic",
    write: false,
    packages: "external",
  });
  let index = 0,
    inflight;
  const state = [],
    writes = [];
  const overrides = {
    react: {
      ...require("react"),
      useState: (initial) => {
        const cursor = index++;
        if (!(cursor in state)) state[cursor] = initial;
        return [
          state[cursor],
          (next) => {
            state[cursor] = next;
          },
        ];
      },
    },
    "react-native": { View: "View", Text: "Text", Pressable: "Pressable" },
    "@getpaseo/plugin/client": {
      usePaseo: () => ({
        agents: {
          ref: (id) => ({
            setMetadata: async (patch) => writes.push([id, patch]),
          }),
        },
      }),
    },
    "@tanstack/react-query": {
      useMutation: ({ mutationFn, onSuccess }) => ({
        reset() {},
        mutate: (value) => {
          inflight = mutationFn(value).then(onSuccess);
        },
      }),
    },
  };
  const module = { exports: {} };
  new Function("require", "module", "exports", compiled.outputFiles[0].text)(
    (name) => overrides[name] ?? require(name),
    module,
    module.exports,
  );
  const notes = ["a", "b"].map((char, i) => ({
    id: "paseo-rooms.saved-note.v1." + char.repeat(64),
    text: "Note " + i,
    savedAt: "2026-01-02T00:00:00.000Z",
  }));
  function buttons() {
    index = 0;
    const tree = module.exports.SavedRoomNotes({
      sourceId: "source",
      colors: {},
      notes,
    });
    const rows = [];
    function visit(node) {
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      if (!node || typeof node !== "object") return;
      if (node.props?.onPress) rows.push(node.props);
      visit(node.props?.children);
    }
    visit(tree);
    return rows;
  }
  buttons()
    .find((b) => b.label === "Saved room notes (2)")
    .onPress();
  buttons()
    .filter((b) => b.label === "Remove note…")[1]
    .onPress();
  assert.deepEqual(writes, []);
  buttons()
    .find((b) => b.label === "Cancel")
    .onPress();
  assert.deepEqual(writes, []);
  buttons()
    .filter((b) => b.label === "Remove note…")[1]
    .onPress();
  buttons()
    .find((b) => b.label === "Confirm removal")
    .onPress();
  await inflight;
  assert.deepEqual(writes, [["source", { [notes[1].id]: null }]]);
});
