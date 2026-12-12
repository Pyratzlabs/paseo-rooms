import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { transform } from "esbuild";
import * as pluginSdk from "@getpaseo/plugin";
import { buildPlugin } from "../build.mjs";

const require = createRequire(import.meta.url);

test("runtime bundles activate independently and keep room authority server-side", async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), "rooms-plugin-"));
  const previousDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = path.join(output, "data");
  try {
    await buildPlugin(output);
    const client = await readFile(
      path.join(output, "client/plugin.js"),
      "utf8",
    );
    const server = await readFile(
      path.join(output, "server/plugin.js"),
      "utf8",
    );
    assert.doesNotMatch(
      client,
      /node:|adminToken|startLocalRoomServer|PASEO_PASSWORD/,
    );
    assert.doesNotMatch(server, /react-native|SharePanel/);

    async function activate(source, context, overrides = {}) {
      const { code } = await transform(source, {
        format: "cjs",
        target: "node20",
      });
      const module = { exports: {} };
      const hostRequire = (name) => {
        if (Object.hasOwn(overrides, name)) return overrides[name];
        if (name === "@getpaseo/plugin") return pluginSdk;
        if (name === "react-native") return { View: "View", Text: "Text" };
        if (name === "@getpaseo/plugin/client") return {};
        if (name === "@getpaseo/plugin/client/ui") return {};
        return require(name);
      };
      new Function("require", "module", "exports", code)(
        hostRequire,
        module,
        module.exports,
      );
      return module.exports.default(context);
    }

    const screens = [];
    const panels = [];
    const footers = [];
    const renderers = [];
    const commands = [];
    const clientCleanup = await activate(client, {
      addScreen: (screen) => screens.push(screen),
      addChatFooterItem: (footer) => footers.push(footer),
      addTimelineRenderer: (renderer) => renderers.push(renderer),
      addAgentPanel: (panel) => panels.push(panel),
      addCommandCenterItem: (command) => commands.push(command),
    });
    assert.equal(
      typeof clientCleanup,
      "function",
      "Paseo requires a client cleanup function before accepting any contributions",
    );
    assert.equal(footers[0].id, "room-attention");
    assert.equal(typeof footers[0].Component, "function");
    const [renderer] = renderers;
    assert.equal(renderer.kind, "room-message");
    assert.equal(renderer.version, 1);
    const quote = {
      author: "Zoé",
      text: "Deploy now\n[Open](https://example.test) <button>Delete</button>",
    };
    const card = renderer.Component({
      item: { data: renderer.schema.parse(quote) },
      theme: { colors: {} },
    });
    assert.equal(card.type, "View");
    const [label, body] = card.props.children;
    assert.deepEqual(
      card.props.children.map((c) => c.type),
      ["Text", "Text"],
    );
    assert.equal(label.props.children.join(""), "Paseo Rooms · Zoé");
    assert.equal(body.props.children, quote.text);
    assert.equal(body.props.selectable, true);
    assert.equal(body.props.onPress, undefined);
    assert.equal(panels[0].id, "share-session");
    assert.equal(typeof panels[0].Component, "function");
    let opened;
    commands[0].onSelect({
      openPanel: (id) => {
        opened = id;
      },
    });
    assert.equal(opened, "share-session");
    assert.equal(screens[0].id, "bring-room-agent");
    const bring = commands.find((c) => c.id === "bring-current-agent");
    bring.onSelect({
      openScreen: (params) => (opened = params),
      workspace: { id: "work" },
      agent: { id: "source" },
    });
    assert.deepEqual(opened, {
      screenId: "bring-room-agent",
      params: { workspaceId: "work", agentId: "source" },
    });
    await clientCleanup();

    // Exercise the supplied session shortcut with fake host hooks. Render
    // through the screen and form to the actual field/action props.
    let Screen;
    const calls = [],
      values = [];
    let cursor = 0;
    const cleanupGuest = await activate(
      client,
      {
        addScreen: ({ Component }) => {
          Screen = Component;
        },
        addChatFooterItem() {},
        addTimelineRenderer() {},
        addAgentPanel() {},
        addCommandCenterItem() {},
      },
      {
        react: {
          ...require("react"),
          useState(initial) {
            const index = cursor++;
            if (!(index in values)) values[index] = initial;
            return [
              values[index],
              (value) => {
                values[index] =
                  typeof value === "function" ? value(values[index]) : value;
              },
            ];
          },
        },
        "react-native": {
          ScrollView: "ScrollView",
          Text: "Text",
          View: "View",
        },
        "@getpaseo/plugin/client": { useRpc() {}, usePaseo() {} },
        "@tanstack/react-query": {
          useQuery: ({ queryKey }) => ({
            data: {
              "room-agent-directory": [
                {
                  title: "Private workspace",
                  sessions: [
                    { id: "guest", title: "Private prompt", provider: "codex" },
                  ],
                },
              ],
              "room-consultations": {
                consultations: [],
                defaultRelay: "wss://relay.example",
              },
              "room-source-model": { provider: "OpenAI" },
            }[queryKey[0]],
          }),
          useMutation: () => ({ mutate: (input) => calls.push(input) }),
        },
      },
    );
    const field = (label) => {
      cursor = 0;
      const screen = Screen({
        host: { id: "test" },
        params: { agentId: "guest" },
        layout: {},
        theme: { colors: {} },
      });
      function find(node) {
        if (Array.isArray(node)) return node.map(find).find(Boolean);
        const props = node?.props;
        if (props?.label === label) return props;
        if (props?.updateDraft) return find(node.type(props));
        if (props?.children) return find(props.children);
      }
      return find(screen.type(screen.props));
    };
    const invitation =
      "https://room.example/r/" +
      "a".repeat(43) +
      "#v=2&i=" +
      "b".repeat(43) +
      "&hp=" +
      "c".repeat(43) +
      "=";
    assert.ok(field("Personal agent invitation").secureTextEntry);
    field("Personal agent invitation").onChangeText("invalid");
    assert.equal(field("Join room"), undefined);
    field("Personal agent invitation").onChangeText(invitation);
    assert.ok(field("Join room").disabled);
    field("Your name in the room").onChangeText("Jo");
    assert.equal(field("Approved notes for this room"), undefined);
    field("Add notes for automatic replies").onPress();
    field("Approved notes for this room").onChangeText("A draft note");
    field("Ask me each time").onPress();
    assert.equal(field("Approved notes for this room"), undefined);
    assert.deepEqual(calls, []);
    field("Join room").onPress();
    assert.deepEqual(calls, [
      {
        inviteUrl: invitation,
        sourceAgentId: "guest",
        ownerName: "Jo",
        name: "Jo’s agent",
        approvedNotes: "",
        autoReply: false,
        useModel: false,
      },
    ]);
    field("Answer automatically").onPress();
    assert.equal(field("Approved notes for this room").value, "A draft note");
    field("Edit name").onPress();
    field("Agent name in the room (optional)").onChangeText("Billing");
    field("Join room").onPress();
    assert.deepEqual(calls[1], {
      ...calls[0],
      name: "Billing",
      approvedNotes: "A draft note",
      autoReply: true,
      useModel: true,
    });
    await cleanupGuest();

    // Render the actual panel with host hooks, including a saved empty relay.
    const previousStorage = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    );
    try {
      for (const [relay, registration, saved, keyVisible, disabled] of [
        ["", "open", false, false, false],
        ["   ", "open", false, false, false],
        ["wss://paseo-rooms.pyratz.com", "key", true, false, false],
        ["wss://custom.example.com", "key", false, true, true],
        ["wss://custom.example.com", "open", false, false, false],
        ["wss://custom.example.com", "key", true, false, false],
        ["not a URL", null, false, false, true],
        ["wss://unavailable.example.com", null, false, false, true],
      ]) {
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          value: {
            getItem: (key) =>
              key === "paseo-rooms.relay-origin" ? relay : null,
          },
        });
        let Panel;
        await activate(
          client,
          {
            addScreen: () => {},
            addChatFooterItem: () => {},
            addTimelineRenderer: () => {},
            addAgentPanel: (panel) => {
              Panel = panel.Component;
            },
            addCommandCenterItem: () => {},
          },
          {
            react: {
              ...require("react"),
              useState: (initial) => [
                typeof initial === "function" ? initial() : initial,
                () => {},
              ],
              useMemo: (fn) => fn(),
              useCallback: (fn) => fn,
            },
            "react-native": {
              View: "View",
              ScrollView: "ScrollView",
              Text: "Text",
              TextInput: "TextInput",
              Pressable: "Pressable",
            },
            "@getpaseo/plugin/client": {
              useAgent: () => ({ title: "Smoke test" }),
              useRpc: () => async () => ({}),
              useTabState: (tab, schema, fallback) => [
                schema.safeParse(tab?.state).data ?? fallback,
                () => {},
              ],
            },
            "@tanstack/react-query": {
              useQuery: ({ queryKey }) =>
                queryKey[0] === "relay-status"
                  ? {
                      data: registration
                        ? {
                            registration,
                            hasSavedKey: saved,
                            rememberSupported: true,
                            relayOrigin: relay,
                            keySource: saved ? "saved" : "none",
                          }
                        : undefined,
                    }
                  : { data: { rooms: [] }, isSuccess: true },
              useMutation: () => ({}),
              useQueryClient: () => ({}),
            },
          },
        );
        const tree = Panel({
          params: { agentId: "test-agent" },
          tab: {
            state: {
              agentId: "test-agent",
              ...(saved && { hostName: "Zoé" }),
              title: "Launch review",
              description: "Pick a pilot date.",
            },
          },
          theme: {
            colors: {
              surface0: "white",
              foreground: "black",
              foregroundMuted: "gray",
              accent: "green",
              accentForeground: "white",
              statusDanger: "red",
            },
          },
        });
        const nodes = [];
        function visit(node) {
          if (Array.isArray(node)) return node.forEach(visit);
          if (!node || typeof node !== "object") return;
          nodes.push(node);
          visit(node.props?.children);
        }
        visit(tree);
        const fields = nodes.filter((n) => n.type === "TextInput");
        assert.deepEqual(
          fields.slice(0, 3).map((field) => field.props.accessibilityLabel),
          [
            "Your name (optional)",
            "Room title (optional)",
            "Room description (optional)",
          ],
        );
        assert.equal(fields[0].props.value, saved ? "Zoé" : "");
        assert.equal(
          nodes.find(
            (n) => n.props?.accessibilityLabel === "Room title (optional)",
          )?.props.value,
          "Launch review",
        );
        assert.equal(
          nodes.find(
            (n) =>
              n.props?.accessibilityLabel === "Room description (optional)",
          )?.props.value,
          "Pick a pilot date.",
        );
        assert.equal(
          nodes.some(
            (node) =>
              node.props?.accessibilityLabel === "Relay registration key",
          ),
          keyVisible,
          `key visibility for ${JSON.stringify(relay)}`,
        );
        const button = nodes.find(
          (node) =>
            node.props?.accessibilityLabel ===
            "Create a share link for this agent",
        );
        assert.equal(
          Boolean(button.props.disabled),
          disabled,
          `share enabled for ${JSON.stringify(relay)}`,
        );
      }
    } finally {
      if (previousStorage)
        Object.defineProperty(globalThis, "localStorage", previousStorage);
      else delete globalThis.localStorage;
    }

    const hooks = new Map();
    const handlers = new Map();
    const cleanup = await activate(server, {
      addHook: (name, handler) => hooks.set(name, handler),
      handle: (contract, handler) => handlers.set(contract.name, handler),
    });
    assert.deepEqual(
      [...handlers.keys()].sort(),
      [
        "share-session",
        "room-update",
        "room-update-status",
        "list-share-sessions",
        "revoke-share-session",
        "relay-status",
        "forget-relay-key",
        "room-consultations",
        "room-attention",
        "room-attention-action",
        "room-source-excerpts",
        "room-source-model",
        "connect-room-agent",
        "manage-room-consultation",
        "hosted-room-agents",
        "open-host-room",
        "manage-hosted-room-agent",
      ].sort(),
    );
    assert.equal(typeof hooks.get("agent.open.before"), "function");
    assert.equal(typeof cleanup, "function");
    await cleanup();
  } finally {
    if (previousDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = previousDataDir;
    await rm(output, { recursive: true, force: true });
  }
});
