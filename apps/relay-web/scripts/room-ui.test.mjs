import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const page = await readFile(
  new URL("../public/room.html", import.meta.url),
  "utf8",
);
const app = await readFile(
  new URL("../web/src/App.tsx", import.meta.url),
  "utf8",
);
const styles = await readFile(
  new URL("../web/src/styles.css", import.meta.url),
  "utf8",
);
const timeline = await readFile(
  new URL("../web/src/timeline.ts", import.meta.url),
  "utf8",
);
const nameGate = await readFile(
  new URL("../web/src/components/NameGate.tsx", import.meta.url),
  "utf8",
);
const participants = await readFile(
  new URL("../web/src/components/Participants.tsx", import.meta.url),
  "utf8",
);
const timelineComponent = await readFile(
  new URL("../web/src/components/Timeline.tsx", import.meta.url),
  "utf8",
);
const landing = await readFile(
  new URL("../public/index.html", import.meta.url),
  "utf8",
);
const server = await readFile(
  new URL("../src/server.ts", import.meta.url),
  "utf8",
);
const relay = await readFile(
  new URL("../src/relay/relay.ts", import.meta.url),
  "utf8",
);
const secureClient = await readFile(
  new URL("../web/src/secure-room-client.ts", import.meta.url),
  "utf8",
);
const roomWebSocket = await readFile(
  new URL("../web/src/room-websocket.ts", import.meta.url),
  "utf8",
);
const relayOrigin = await readFile(
  new URL("../web/src/relay-origin.ts", import.meta.url),
  "utf8",
);

test("room setup starts with three apps and keeps alternate instructions collapsed", async () => {
  const link = await readFile(
    new URL("../web/src/components/RoomLink.tsx", import.meta.url),
    "utf8",
  );
  assert.match(link, /const apps = \["Paseo", "ChatGPT", "Claude"\] as const/);
  assert.match(link, /ChatGPT: \{ provider: "codex"/);
  assert.match(link, /Claude: \{ provider: "claude"/);
  assert.match(link, /Bring this session to a room/);
  assert.match(link, /Install for Mac/);
  assert.match(link, /Open Agent controls/);
  assert.match(link, /sessions\[app\]\.provider/);
  assert.match(link, /selectApp\(external, true\)/);
  assert.match(link, /window\.location\.assign\(url\)/);
  assert.match(link, /<strong>Join room<\/strong>/);
  assert.match(
    link,
    /<summary>Other ways to connect<\/summary>[\s\S]+?<DirectConnection[\s\S]+?<ManualCodex[\s\S]+?<ChatBriefForm/,
  );
  assert.doesNotMatch(link, /<DirectConnection[^>]* expanded/);
  assert.match(link, /<TerminalSetup/);
  assert.match(link, /join=\{connector\.join\}/);
  assert.equal(link.match(/download=\{connector\.filename\}/g)?.length, 2);
  assert.match(link, /copy\(connector\.manual\)/);
  assert.doesNotMatch(
    link,
    /~\/Downloads\/paseo-rooms-(?:join|connector)\.cjs/,
  );
  const setup = await readFile(
    new URL("../web/src/components/TerminalSetup.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    setup,
    /prepareLaunch|Copy one-time code|Agent controls|window\.open|clipboard\.read|localStorage|sessionStorage/,
  );
  assert.match(setup, /input\.value = ""/);
  const inline = await readFile(
    new URL("../web/src/components/InlineAgent.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(inline, /localStorage|sessionStorage|window\.open/);
  assert.match(inline, /send replies automatically/);
  assert.match(inline, /read-only copy[^]*recent shared chat/);
  assert.match(inline, /consent: true/);
  assert.match(inline, /canReturnContext: response\.canReturnContext === true/);
  assert.match(inline, /canReturnContext && \{ returnContext: true \}/);
  assert.match(
    inline,
    /canReturnContext && \([\s\S]*?When the host ends the room[\s\S]*?agent\.provider === "claude" &&\s*"Joining lets Rooms add a temporary hook to your Claude Code user settings when saving\.[^"]*prompts across your chats[^"]*then removes itself/,
  );
  assert.match(inline, /Send to room/);
  assert.match(link, /Ask Codex[\s\S]*?Send to room/);
});

test("reconnecting is distinct from approval and protects the unsent draft", async () => {
  const composer = await readFile(
    new URL("../web/src/components/Composer.tsx", import.meta.url),
    "utf8",
  );
  assert.match(app, /Reconnecting…/);
  assert.doesNotMatch(app, /Waiting for host/);
  assert.match(composer, /Keep this tab open/);
  assert.match(composer, /!connected/);
});

test("the public root is a responsive, accessible Paseo Rooms landing page", () => {
  assert.match(
    landing,
    /<meta name="viewport" content="width=device-width, initial-scale=1"/,
  );
  assert.match(
    landing,
    /<h1 id="headline">Share a live coding session\.<\/h1>/,
  );
  assert.match(
    landing,
    /Invite teammates or clients to follow the work and give feedback in their browser\./,
  );
  assert.match(landing, /room-conversation-v5\.png/);
  assert.match(landing, /room-question-v5\.png/);
  assert.match(landing, /made-tommy-medium\.woff2/);
  assert.match(landing, /href="\/docs\/"/);
  assert.match(landing, /@media \(max-width:\s*720px\)/);
  assert.match(server, /landingAssetResponse/);
  assert.match(server, /parts\[0\] === "landing"/);
  assert.match(relay, /staticDocument\(res, "index\.html"\)/);
  assert.match(relay, /safeAsset\(\s*res,\s*"landing"/);
});

test("the public landing advertises the same share image on Open Graph and Twitter", async () => {
  const imageUrl = "https://paseo-rooms.pyratz.com/landing/paseo-rooms-og.png";
  assert.ok(landing.includes(`property="og:image" content="${imageUrl}"`));
  assert.ok(landing.includes(`name="twitter:image" content="${imageUrl}"`));
  const image = await readFile(
    new URL("../public/landing/paseo-rooms-og.png", import.meta.url),
  );
  assert.equal(image.readUInt32BE(16), 1200);
  assert.equal(image.readUInt32BE(20), 630);
});

test("the public header keeps navigation focused on Paseo Rooms", () => {
  const header = landing.match(/<header\b[^>]*>([\s\S]*?)<\/header>/)?.[1];
  assert.ok(header);
  assert.equal((header.match(/<nav\b/g) ?? []).length, 1);
  assert.match(header, /Paseo Rooms home/);
  assert.match(header, /<strong>Pyratz<\/strong> Intelligence/);
  assert.match(header, /href="\/docs\/"/);
  assert.match(header, /href="https:\/\/github\.com\/Pyratzlabs\/paseo-rooms"/);
  assert.match(header, /href="\/docs\/how-to\/install-the-plugin"/);
  assert.doesNotMatch(
    header,
    /pyratzcorp\.com\/(?:assistant|en\/(?!intelligence"))/,
  );
});

test("the public relay owns the built documentation site", () => {
  assert.match(server, /function docsResponse/);
  assert.match(server, /parts\[0\] === "docs"/);
  assert.match(relay, /function docsDocument/);
  assert.match(relay, /parts\[0\] === "docs"/);
});

test("the public room is a Vite entry with relay-owned immutable assets", () => {
  assert.match(page, /<div id="root"><\/div>/);
  assert.doesNotMatch(page, /__ROOM_BASE__/);
  assert.match(page, /src="\/assets\/room-/);
  assert.match(page, /href="\/assets\/room-/);
  assert.match(server, /function publicAssetResponse/);
  assert.match(relay, /staticDocument\(res, "room\.html"\)/);
  assert.match(relay, /parts\[0\] === "assets"/);
});

test("the React room keeps live, error, question, and composer behavior", () => {
  assert.match(app, /aria-live="polite"/);
  assert.match(app, /aria-busy=\{!room\}/);
  assert.match(app, /api\.answer\(token, question\.id, actionId\)/);
  assert.match(app, /api\.message\(token, message, name\)/);
  assert.match(app, /roomSocket\(token\)/);
  assert.match(app, /event.type === "permission_requested"/);
  assert.doesNotMatch(timeline, /The agent needs the host to respond in Paseo/);
});

test("secure rooms submit only through their encrypted session", () => {
  assert.doesNotMatch(
    app,
    /try \{\s*await api\.(message|answer|answerPrompts)/,
  );
  assert.match(app, /if \(secureInvite\.current\) \{/);
  assert.match(app, /await session\.sendMessage\(message\)/);
  assert.match(
    app,
    /if \(!\(await session\.answer\(question\.id, actionId\)\)\) return/,
  );
  assert.match(
    app,
    /if \(!\(await session\.answerPrompts\(question\.id, answers\)\)\) return/,
  );
  assert.match(app, /event\.type === "permission_resolved"/);
});

test("the room loads and saves encrypted invite identity around the welcome", () => {
  assert.match(app, /readSecureRoomIdentity\(token\)/);
  assert.match(
    app,
    /persistSecureRoomIdentity\(\s*invite,\s*attention\.name,\s*resumeSecret\.current,?\s*\)/,
  );
  assert.match(
    secureClient,
    /export function secureInviteFromLocation[\s\S]*?relayOrigin: relayOrigin \?\? undefined/,
  );
});

test("the secure client can be served separately from the relay", () => {
  assert.match(
    secureClient,
    /openRoomSocket\(invite.routeId, invite.relayOrigin/,
  );
  assert.match(roomWebSocket, /relayWebSocketUrl\(`\/v2\/rooms\//);
  assert.match(
    roomWebSocket,
    /relayOrigin\s*\?\s*`\$\{relayOrigin\}\/v2\/rooms/,
  );
  assert.match(relayOrigin, /VITE_PASEO_ROOMS_RELAY_ORIGIN/);
  assert.match(relayOrigin, /relayWebSocketUrlFor/);
  assert.match(relayOrigin, /requiresCustomRelayConfirmation/);
  assert.match(app, /Connect to a custom relay/);
  assert.match(app, /Connect to this relay/);
});

test("secure rooms tolerate Paseo lifecycle events the renderer does not display", () => {
  assert.match(secureClient, /value\.type === "thread_started"/);
  assert.match(secureClient, /value\.type === "attention_required"/);
  assert.match(secureClient, /event !== "unsupported"/);
});

test("the React room gates live participation on a name and renders presence", () => {
  assert.match(
    app,
    /socket\?\.send\(JSON\.stringify\(\{ type: "hello", name \}\)\)/,
  );
  assert.match(app, /frame\.type === "presence"/);
  assert.match(app, /<NameGate/);
  assert.match(app, /<Participants/);
  assert.match(nameGate, /What should we call you\?/);
  assert.match(participants, /People/);
  assert.match(styles, /\.room-body/);
  assert.match(styles, /\.participants/);
});

const connectorFixture =
  "console.log(JSON.stringify([__filename, process.argv[1], process.argv[2]]))";
async function roomComponents() {
  const bundle = await build({
    define: {
      __ROOMS_CONNECTOR_SHA256__: JSON.stringify(
        createHash("sha256").update(connectorFixture).digest("hex"),
      ),
    },
    stdin: {
      contents: `
        export { TerminalSetup } from "./components/TerminalSetup";
        export { Timeline } from "./components/Timeline";
        export { InlineAgents } from "./inline-agent";
        export { Participants } from "./components/Participants";
        export { RoomNavigation } from "./components/RoomNavigation";
        export { LeaveWithContext } from "./components/GuestContext";
        export { AgentDirectory } from "./components/AgentDirectory";
        export { contextTargets, createContextSaver, saveBeforeLeave } from "./agent-context";
        export { roomRecipients, routePreview, mentionAt } from "./recipients";
        export { discussionIntent } from "../../shared/discussion-intent";
        export { connectorDownload } from "./connector-download";
      `,
      resolveDir: new URL("../web/src/", import.meta.url).pathname,
    },
    bundle: true,
    platform: "node",
    write: false,
    format: "cjs",
    loader: { ".svg": "dataurl", ".css": "empty" },
    external: ["react", "react/*", "react-dom/*", "mermaid", "dompurify"],
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  return module.exports;
}

const {
  TerminalSetup,
  Timeline,
  InlineAgents,
  Participants,
  RoomNavigation,
  AgentDirectory,
  LeaveWithContext,
  contextTargets,
  createContextSaver,
  saveBeforeLeave,
  roomRecipients,
  routePreview,
  mentionAt,
  discussionIntent,
  connectorDownload,
} = await roomComponents();

test("the sidebar offers context only to the approved agent’s owner and respects save updates", async () => {
  const first = {
    id: "original",
    name: "QA",
    canSaveContext: true,
    status: "approved",
  };
  const other = { ...first, id: "someone-else" };
  const pending = { ...first, id: "pending", status: "pending" };
  const legacy = { ...first, id: "legacy", canSaveContext: undefined };
  const room = {
    agents: [first, other, legacy],
    ownedAgents: [first, pending, legacy],
  };
  const requests = [];
  const session = { saveAgentContext: async (id) => requests.push(id) };
  const save = createContextSaver(() => {});
  const targets = (removing = null) =>
    contextTargets(room, session, removing, {}, save);
  const directory = () =>
    renderToStaticMarkup(
      React.createElement(AgentDirectory, {
        agents: room.agents.map((entry) => ({
          ...entry,
          name: entry.id,
          ownerName: "Sam",
        })),
        owned: room.ownedAgents,
        contextTargets: targets(),
        online: true,
        pause: async () => {},
        remove: () => {},
        open: () => {},
        removing: null,
        removeError: null,
      }),
    );
  const initial = directory();
  assert.match(initial, /Actions for original/);
  assert.doesNotMatch(initial, /Actions for (Host agent|someone-else)/);
  assert.equal(initial.match(/Bring back context/g)?.length, 1);
  assert.match(
    initial,
    /popover="auto".*Bring back context.*Pause agent.*Remove from room/,
  );
  assert.equal(initial.match(/Pause agent/g)?.length, 2);
  assert.equal(initial.match(/Remove from room/g)?.length, 3);
  assert.equal(await saveBeforeLeave(targets(first.id)), null);
  assert.deepEqual(requests, []);
  await targets()[0].save();
  first.contextSaved = true;
  assert.match(directory(), /Context saved/);
  assert.doesNotMatch(directory(), /Bring back context/);
  await saveBeforeLeave(targets());
  assert.deepEqual(requests, [first.id]);
  first.contextSaved = false;
  assert.match(directory(), /Bring back context/);
});

test("copying a failed recap is available only for the affected agent in both controls", () => {
  const agent = {
    id: "agent-1",
    name: "QA",
    ownerName: "Sam",
    status: "approved",
    canSaveContext: true,
  };
  const failed = {
    ...agent,
    supported: true,
    failed: true,
    status: "Couldn’t save.",
    recap: "Private quoted recap",
  };
  const render = (target) => [
    renderToStaticMarkup(
      React.createElement(AgentDirectory, {
        agents: [agent],
        owned: [agent],
        contextTargets: [target],
        online: true,
      }),
    ),
    renderToStaticMarkup(
      React.createElement(LeaveWithContext, { targets: [target] }),
    ),
  ];
  for (const html of render(failed)) {
    assert.match(html, /aria-label="Copy recap for QA"/);
    assert.doesNotMatch(html, /Private quoted recap/);
  }
  for (const override of [
    { failed: false },
    { recap: "" },
    { supported: false },
  ]) {
    for (const html of render({ ...failed, ...override })) {
      assert.doesNotMatch(html, /Copy recap|Private quoted recap/);
    }
  }
});

test("Save and leave joins in-flight saves, retries only failures, and accepts empty discussions", async () => {
  const agents = ["Paseo", "Claude", "Codex"].map((name) => ({
    id: name,
    name,
    canSaveContext: true,
    status: "approved",
  }));
  const room = { agents, ownedAgents: agents };
  const progress = {};
  const save = createContextSaver((id, status) => {
    progress[id] = status;
  });
  const calls = [];
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  let retry = false;
  const session = {
    async saveAgentContext(id) {
      calls.push(id);
      if (id === "Paseo") await pending;
      if (id === "Claude" && !retry) throw new Error("context_failed");
      if (id === "Codex" && retry) throw new Error("context_empty");
      agents.find((a) => a.id === id).contextSaved = true;
    },
  };
  const targets = () => contextTargets(room, session, null, progress, save);
  const offer = () =>
    renderToStaticMarkup(
      React.createElement(LeaveWithContext, { targets: targets() }),
    );
  const initial = offer();
  assert.match(
    initial,
    /<dialog [^>]*aria-labelledby="leave-heading" aria-describedby="leave-description"/,
  );
  assert.match(initial, /id="leave-heading"[^>]*>Save context before leaving/);
  assert.match(initial, /id="leave-description"/);
  assert.match(initial, /Save and leave.*Leave without saving.*Cancel/);
  const sidebar = targets()[0].save();
  assert.match(offer(), /Saving…/);
  const leaving = saveBeforeLeave(targets());
  assert.deepEqual(calls, ["Paseo", "Claude", "Codex"]);
  release();
  assert.equal(await sidebar, "saved");
  assert.equal(await leaving, null);
  const failed = offer();
  const failedRows = failed.match(/<li data-failed="true".*?<\/li>/g);
  assert.equal(failedRows?.length, 1);
  assert.match(failedRows[0], /Claude<\/bdi><span role="status">Couldn’t save/);
  assert.match(failed, /Retry and leave.*Leave without saving.*Cancel/);
  retry = true;
  assert.equal(await saveBeforeLeave(targets()), 1);
  assert.deepEqual(calls, ["Paseo", "Claude", "Codex", "Claude"]);
  agents[2].contextSaved = false;
  assert.equal(await saveBeforeLeave(targets()), 0);
  assert.match(offer(), /No discussion to save yet/);
});

test("an offline or unavailable agent never blocks leaving without saving", async () => {
  const agent = {
    id: "qa",
    name: "QA",
    canSaveContext: true,
    status: "approved",
  };
  const room = { agents: [agent], ownedAgents: [agent] };
  const progress = {};
  const save = createContextSaver((id, status) => {
    progress[id] = status;
  });
  const session = {
    async saveAgentContext() {
      throw new Error("context_unavailable");
    },
  };
  const targets = () => contextTargets(room, session, null, progress, save);
  const offer = () =>
    renderToStaticMarkup(
      React.createElement(LeaveWithContext, { targets: targets() }),
    );
  assert.equal(await saveBeforeLeave(targets()), null);
  assert.match(offer(), /Reconnect your agent and try again/);
  assert.equal(
    contextTargets(room, null, null, progress, save)[0].canAutoSave,
    false,
  );
  agent.offline = true;
  assert.equal(targets()[0].canAutoSave, false);
  assert.equal(targets()[0].save, undefined);
  assert.match(offer(), /Offline\. Reconnect to save/);
  assert.match(offer(), /disabled="">Save and leave/);
  assert.match(offer(), /class="agent-secondary">Leave without saving/);
  assert.equal(await saveBeforeLeave(targets()), null);
});

test("the room rail opens only the other suite destinations without sending a referrer", () => {
  const markup = renderToStaticMarkup(
    React.createElement(RoomNavigation, null, "Room controls"),
  );
  const links = [...markup.matchAll(/<a\s[^>]*>/g)].map(([tag]) => tag);
  assert.deepEqual(
    links.map((link) => link.match(/href="([^"]+)"/)?.[1]),
    [
      "https://pyratzcorp.com/en/intelligence",
      "https://mrchief.ai/",
      "https://echo.pyratz.com/",
      "https://rainmaker.pyratz.com/",
      "https://code-voucher.pyratz.com/",
      "https://grants.mrchief.ai/",
      "https://adsgroom.pyratz.com/",
    ],
  );
  for (const link of links) {
    assert.match(link, /target="_blank"/);
    assert.match(link, /rel="noopener noreferrer"/);
    assert.match(link, /aria-label="[^"]+"/);
  }
  assert.equal(markup.match(/Room controls/g)?.length, 1);
});

test("the first setup view shows one copy button and the private paste field together", () => {
  for (const [provider, mac] of [
    ["Codex", true],
    ["Claude Code", false],
  ]) {
    const markup = renderToStaticMarkup(
      React.createElement(TerminalSetup, {
        provider,
        mac,
        join: "test-command",
        pair() {},
      }),
    );
    assert.match(markup, /<button[^>]*>.*?Copy command.*?<\/button>/);
    assert.equal(markup.match(/<button/g)?.length, 1);
    assert.match(
      markup,
      /<details[^>]*><summary>View command<\/summary>.*test-command.*<\/details>.*<input[^>]*type="password"/,
    );
    assert.match(markup, /autoComplete="off"/i);
    assert.match(markup, /90 seconds/);
    assert.match(
      markup,
      mac
        ? /Mac copies the code automatically.*⌘V/
        : /Copy the code shown in Terminal/,
    );
    assert.doesNotMatch(
      markup,
      /<details[^>]* open|Show command again|Connect my agent|I have this version/,
    );
  }
  const untrusted = renderToStaticMarkup(
    React.createElement(TerminalSetup, {
      provider: "Codex",
      mac: true,
      join: null,
      pair() {},
    }),
  );
  assert.match(untrusted, /can’t verify/);
  assert.doesNotMatch(untrusted, /<input|<button/);
});

test("quick join only launches an official, versioned asset and preserves manual downloads", () => {
  const filename = "paseo-rooms-connector-ba_D-123.cjs";
  const current = connectorDownload("/assets/" + filename);
  const command = "node ~/Downloads/" + filename;
  assert.equal(current.filename, filename);
  assert.equal(current.command, command);
  assert.equal(current.manual, command + " --codex");
  assert.match(current.join, /^[\x20-\x7e]{1,1999}$/);
  assert.match(
    current.join,
    /^node -e '[^'\r\n]+' paseo-rooms-connector-ba_D-123\.cjs --room$/,
  );
  for (const asset of [
    "/paseo-rooms/assets/" + filename,
    "https://other.invalid/assets/" + filename,
    "/assets/" + filename + "?v=1",
    "/assets/" + filename + "#secret",
    "/assets/paseo-rooms-connector-$(id).cjs",
    "/assets/../assets/" + filename,
    "/assets/paseo-rooms-connector.cjs",
  ])
    assert.equal(connectorDownload(asset).join, null);
  const local = connectorDownload("/dev/paseo-rooms-connector.cjs");
  assert.match(local.filename, /^paseo-rooms-connector-[\w-]+\.cjs$/);
  assert.equal(local.manual, "node ~/Downloads/" + local.filename + " --codex");
});

test("the pasted command reuses verified bytes and fails closed on bad downloads and symlinks", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "rooms setup-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const downloads = join(home, "Downloads");
  const cache = join(home, ".cache", "paseo-rooms");
  const stub = join(home, "fetch.cjs");
  await mkdir(downloads);
  await writeFile(
    stub,
    `
    globalThis.fetch = async (url, opts) => {
      if (url !== "https://paseo-rooms.pyratz.com/assets/" + process.argv[1] ||
          opts.redirect !== "error" || process.env.MODE === "offline")
        throw Error("Unexpected network request");
      return new Response(process.env.MODE === "bad" ? "console.log('unsafe')" : ${JSON.stringify(connectorFixture)});
    };
  `,
  );
  const shellPath = existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh";
  const run = (asset, mode, shell = shellPath) =>
    spawnSync(shell, ["-c", asset.join], {
      cwd: home,
      encoding: "utf8",
      timeout: 5000,
      env: {
        HOME: home,
        PATH: process.env.PATH,
        MODE: mode,
        NODE_OPTIONS: '--require="' + stub + '"',
      },
    });
  const first = connectorDownload("/assets/paseo-rooms-connector-ba_D-123.cjs");
  const next = connectorDownload("/assets/paseo-rooms-connector-Second02.cjs");
  const good = (asset, mode, shell) => {
    const result = run(asset, mode, shell);
    assert.equal(result.status, 0, result.stderr);
    const [file, arg, flag] = JSON.parse(result.stdout);
    assert.ok(file.endsWith("/.cache/paseo-rooms/" + asset.filename));
    assert.equal(arg, file);
    assert.equal(flag, "--room");
  };
  const original = join(downloads, first.filename);
  await writeFile(original, connectorFixture);
  good(first, "offline");
  assert.equal((await stat(cache)).mode & 0o777, 0o700);
  assert.equal((await stat(join(cache, first.filename))).mode & 0o777, 0o600);
  await symlink(original, join(downloads, next.filename));
  const failed = run(next, "bad");
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /verification failed/);
  assert.equal(failed.stdout, "");
  assert.deepEqual(await readdir(cache), [first.filename]);
  good(next, "download");
  good(next, "offline", existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/sh");
  await writeFile(join(cache, next.filename), "console.log('outdated')");
  good(next, "download");
  assert.equal(
    await readFile(join(cache, next.filename), "utf8"),
    connectorFixture,
  );
  assert.equal(await readFile(original, "utf8"), connectorFixture);
  const unsafe = connectorDownload(
    "/assets/paseo-rooms-connector-Linked03.cjs",
  );
  await symlink(original, join(cache, unsafe.filename));
  assert.match(run(unsafe, "offline").stderr, /Unsafe cache/);
});

test("typing belongs to the other person and agent review prompts belong to the owner", () => {
  const people = renderToStaticMarkup(
    React.createElement(Participants, {
      selfId: "self",
      participants: [
        { id: "host", role: "host", name: "Host" },
        { id: "self", role: "collaborator", name: "Sam", typing: true },
        { id: "peer", role: "collaborator", name: "Jo", typing: true },
      ],
    }),
  );
  assert.match(people, /Jo is typing/);
  assert.doesNotMatch(people, /Sam is typing/);
  assert.equal(people.match(/activity-dots/g)?.length, 1);
  const agent = { id: "a", name: "QA", ownerName: "Sam" };
  function render(activity, mine = true) {
    const exchange = {
      id: "x",
      agentId: agent.id,
      agentName: agent.name,
      question: "Progress?",
      askedBy: "Host agent",
      status: "pending",
      activity,
    };
    return renderToStaticMarkup(
      React.createElement(Timeline, {
        items: [],
        questions: [],
        collaboration: {
          routing: true,
          agents: [agent],
          exchanges: [exchange],
          ownedAgents: mine ? [agent] : [],
        },
      }),
    );
  }
  assert.match(render("working"), /Working[^]*activity-dots/);
  assert.match(render("consulting"), /Waiting for the host agent/);
  assert.match(render("draft"), /Review the draft/);
  assert.match(render("review"), /Review the question/);
  assert.match(render("failed"), /Couldn’t reply/);
  for (const activity of ["draft", "review", "failed"]) {
    assert.doesNotMatch(render(activity), /Agent controls|activity-dots/);
    assert.doesNotMatch(
      render(activity, false),
      /Agent controls|activity-dots|Review the (draft|question)/,
    );
  }
  assert.doesNotMatch(render(undefined), /Working|activity-dots/);
});

test("private reviews stay on the owner’s matching exchange in chat and discussions", () => {
  const agent = { id: "guest", name: "QA", ownerName: "Sam" };
  const draft = "Unpublished recommendation";
  function render({
    threaded,
    conversation = false,
    automatic = false,
    ownedId = agent.id,
    ownership = "approved",
    controlAgentId = agent.id,
    questionId = "turn",
    proposal = draft,
  }) {
    const exchange = {
      id: "turn",
      agentId: agent.id,
      agentName: agent.name,
      ownerName: agent.ownerName,
      question: "Which sessions are active?",
      askedBy: "Jo",
      status: "pending",
      activity: proposal ? "draft" : "review",
      discussionId: threaded ? "discussion" : undefined,
    };
    const control = {
      id: "private-control",
      provider: "codex",
      online: true,
      state: {
        status: "approved",
        automatic,
        agentId: controlAgentId,
        agentName: agent.name,
        questions: [
          {
            id: questionId,
            askedBy: exchange.askedBy,
            text: exchange.question,
            nativeShareKey: "private-action-key",
            status: "pending",
            proposal,
          },
        ],
      },
    };
    const collaboration = {
      routing: true,
      agents: [agent],
      ownedAgents: [{ ...agent, status: ownership, id: ownedId }],
      exchanges: [exchange],
      threads: threaded
        ? [
            {
              id: "discussion",
              conversation,
              author: "Jo",
              authorId: "person",
              message: "Ask each other about active sessions.",
              status: "pending",
            },
          ]
        : [],
    };
    return renderToStaticMarkup(
      React.createElement(
        InlineAgents.Provider,
        { value: { agents: [control] } },
        React.createElement(Timeline, {
          items: [],
          questions: [],
          collaboration,
        }),
      ),
    );
  }
  for (const variant of [
    { threaded: false },
    { threaded: true },
    { threaded: true, conversation: true },
  ]) {
    const mine = render(variant);
    assert.match(mine, /Unpublished recommendation/);
    assert.equal(mine.match(/Send to room/g)?.length, 1);
    assert.doesNotMatch(mine, /private-action-key|Agent controls/);
    assert.match(
      render({ ...variant, proposal: "" }),
      /Ask Codex for a private draft/,
    );
    const automatic = render({ ...variant, proposal: "", automatic: true });
    assert.match(automatic, /Ask Codex to reply directly/);
    assert.doesNotMatch(automatic, /Send to room/);
    // Identical names and text must never substitute for the ID checks.
    for (const mismatch of [
      { ownedId: "other" },
      { ownership: "pending" },
      { controlAgentId: "other" },
      { questionId: "other" },
    ]) {
      const hidden = render({ ...variant, ...mismatch });
      assert.doesNotMatch(
        hidden,
        /Unpublished recommendation|Send to room|Private review|private-action-key/,
      );
      assert.doesNotMatch(
        render({ ...variant, ...mismatch, proposal: "" }),
        /Ask Codex|Decline question/,
      );
    }
  }
});

test("conversation previews route by membership and tags regardless of wording", () => {
  const qa = { id: "qa", name: "QA", ownerName: "Jo" };
  const finance = { id: "fin", name: "Finance", ownerName: "Lee" };
  const away = { id: "away", name: "Away", ownerName: "Jo", offline: true };
  const paused = {
    id: "paused",
    name: "Paused",
    ownerName: "Jo",
    paused: true,
  };
  const people = [{ id: "host", name: "Host", role: "host" }];
  const preview = (
    message,
    { only = false, image = false, chosen = [], ...extra } = {},
  ) => {
    const collaboration = {
      conversation: true,
      routing: true,
      topicRouting: true,
      hostConsultation: true,
      dialogue: true,
      agents: [qa, finance, away, paused],
      ownedAgents: [qa, away, paused].map((a) => ({
        ...a,
        status: "approved",
      })),
      exchanges: [],
      ...extra,
    };
    return routePreview(
      message,
      { collaboration, recipients: roomRecipients(people, collaboration) },
      chosen,
      only,
      image,
    );
  };
  for (const message of [
    "Thanks!",
    "FYI",
    "Budget for Finance?",
    "😃",
    "What's left?\nThree things.",
    "hola",
    "‘@Finance’",
  ]) {
    const p = preview(message);
    assert.equal(p.blocked, false);
    assert.deepEqual(p.route, {
      conversation: true,
      mode: "auto",
      agentIds: [],
      participantIds: [],
    });
    assert.match(p.hint, /Host agent, QA/);
    assert.doesNotMatch(p.hint, /Finance|Away|Paused/);
  }
  for (const message of [
    "@Finance",
    "@Finance thanks",
    "@Finance, ask the host agent about disk space",
    "@Finance: talk to the host agent about which sessions we can safely remove",
  ]) {
    const p = preview(message);
    assert.equal(p.blocked, false);
    assert.deepEqual(p.route, {
      conversation: true,
      mode: "direct",
      agentIds: ["fin"],
      participantIds: [],
    });
    assert.match(p.hint, /Host agent, Finance/);
    assert.equal(p.suggestedDraft, undefined);
  }
  assert.match(preview("@Host, thanks").hint, /Host agent.*Notify Host/);
  const multi = preview("@Host agent @QA @Finance @Host, hola", {
    exchanges: [{ agentId: qa.id, status: "pending" }],
  });
  assert.equal(multi.blocked, false);
  assert.match(multi.hint, /Queued for QA/);
  assert.deepEqual(multi.route, {
    conversation: true,
    mode: "direct",
    agentIds: ["host-agent", "qa", "fin"],
    participantIds: ["host"],
  });
  assert.match(preview("@Away, later").hint, /Queued for Away/);
  assert.ok(preview("@Paused, yes").blocked);
  for (const options of [{ only: true }, { paused: true }]) {
    assert.deepEqual(preview("@QA @Host, hi", options).route, {
      conversation: true,
      mode: "people",
      agentIds: [],
      participantIds: ["host"],
    });
  }
  assert.ok(preview("@Unknown hello").blocked);
  assert.ok(
    preview("@QA hello", { chosen: [{ ...qa, id: "departed", kind: "agent" }] })
      .blocked,
  );
  assert.ok(
    preview("@QA hello", { agents: [qa, { ...qa, id: "duplicate" }] }).blocked,
  );
  assert.equal(preview("", { image: true }).blocked, false);
  assert.ok(preview("@QA look", { image: true }).blocked);
  assert.ok(preview("a".repeat(1025)).blocked);
  assert.equal(preview("a".repeat(1025), { ownedAgents: [] }).blocked, false);
  assert.ok(preview("a".repeat(3073), { only: true }).blocked);
});

test("conversation chat renders human and agent Markdown once, in order, without loading remote content", () => {
  const hostAnswer = "**Sure!**\n\n1. Check the credentials first. <img src=x>";
  const guestAnswer =
    "¿Por qué?\n**Una pregunta**\n\n![Chart](https://tracker.example/pixel) [unsafe](javascript:alert%281%29)";
  function render(status, secondReply = guestAnswer) {
    return renderToStaticMarkup(
      React.createElement(Timeline, {
        items: [],
        questions: [],
        collaboration: {
          routing: true,
          conversation: true,
          agents: [],
          threads: [
            {
              id: "chat",
              author: "Sam",
              authorId: "person",
              conversation: true,
              message: "**Hola**",
              status,
              answer: secondReply,
            },
          ],
          exchanges: [
            {
              id: "a",
              discussionId: "chat",
              agentId: "host-agent",
              agentName: "Host agent",
              status: "answered",
              question: "internal prompt",
              answer: hostAnswer,
            },
            {
              id: "b",
              discussionId: "chat",
              agentId: "guest",
              agentName: "QA",
              status: "answered",
              question: "internal prompt",
              answer: secondReply,
            },
            ...(status === "pending"
              ? [
                  {
                    id: "c",
                    discussionId: "chat",
                    agentId: "guest",
                    agentName: "QA",
                    status: "pending",
                    activity: "working",
                  },
                ]
              : []),
          ],
        },
      }),
    );
  }
  const echo = render("answered", hostAnswer);
  assert.match(
    echo,
    /QA[^]*<details class="work-detail repeated-reply"><summary>Same reply as <bdi>Host agent<\/bdi><\/summary>[^]*<strong>Sure!<\/strong>[^]*<\/details>/,
  );
  assert.equal(echo.match(/aria-label="Copy room message"/g)?.length, 3);
  assert.doesNotMatch(
    render("answered", hostAnswer + " Correction."),
    /Same reply as/,
  );
  for (const status of ["pending", "answered", "closed"]) {
    const markup = render(status);
    assert.match(
      markup,
      /<strong>Hola<\/strong>[^]*Host agent[^]*<strong>Sure!<\/strong>[^]*<ol>[^]*<li>Check the credentials first\.[^]*QA[^]*¿Por qué\?\n<strong>Una pregunta<\/strong>[^]*Chart unsafe/,
    );
    assert.equal(markup.match(/aria-label="Copy room message"/g)?.length, 3);
    assert.equal(markup.match(/Una pregunta/g)?.length, 1);
    assert.equal(markup.match(/data-thread-reply="chat"/g)?.length, 1);
    assert.doesNotMatch(
      markup,
      /internal prompt|<img|tracker\.example|javascript:|Room summary|Agent discussion/,
    );
    assert.equal(markup.includes("Stop discussion"), status === "pending");
    assert.equal(markup.includes("Discussion closed"), status === "closed");
  }
});

test("a human host tag stays distinct from a request for agent consultation", () => {
  const people = [{ id: "host", name: "Host", role: "host" }];
  const collaboration = {
    agents: [{ id: "qa", name: "QA", ownerName: "Sam" }],
    exchanges: [],
  };
  const recipients = roomRecipients(people, collaboration);
  const preview = (message, hostConsultation = true) =>
    routePreview(
      message,
      { recipients, collaboration: { ...collaboration, hostConsultation } },
      [],
      false,
      false,
    );
  assert.equal(mentionAt("@Host ", 6, recipients), undefined);
  assert.deepEqual(preview("@Host, agent ready?").route.participantIds, [
    "host",
  ]);
  assert.deepEqual(preview("@Host agent ready?").route.agentIds, [
    "host-agent",
  ]);
  const request = "@QA, ask the host agent about disk space";
  assert.match(preview(request).hint, /QA will check with Host agent/);
  assert.equal(preview(request).route.hostConsultation, true);
  assert.equal(preview(request, false).route.hostConsultation, undefined);
  assert.doesNotMatch(preview(request, false).hint, /check with/);
  assert.doesNotMatch(preview("@QA, how are the tests?").hint, /check with/);
});

test("invitations choose a guest first and require exactly one possible partner", () => {
  const qa = { id: "qa", name: "QA" };
  const planning = { id: "plan", name: "Planning" };
  const roster = [qa, planning];
  const hostPair = { first: "qa", second: "host-agent", topic: "Current work" };
  const intro =
    "hey, this other agent is here. Ask your questions and just chat with one another";
  assert.deepEqual(discussionIntent(intro, ["qa"], [qa]), hostPair);
  assert.equal(discussionIntent(intro, ["qa"], roster), "ambiguous");
  assert.equal(
    discussionIntent(intro, ["qa"], [qa, { ...planning, offline: true }]),
    "ambiguous",
  );
  for (const text of [
    "the host agent is here, ask your questions",
    "Talk to the host agent!",
  ]) {
    assert.deepEqual(discussionIntent(text, ["qa"], roster), hostPair);
  }
  assert.deepEqual(
    discussionIntent(
      " ,  ask each other questions",
      ["host-agent", "qa"],
      roster,
    ),
    hostPair,
  );
  assert.deepEqual(
    discussionIntent("chat with planning about disk usage", ["qa"], roster),
    { first: "qa", second: "plan", topic: "disk usage" },
  );
  assert.equal(discussionIntent("chat with Plan", ["qa"], roster), "ambiguous");
  assert.equal(
    discussionIntent(
      "chat with Planning",
      ["qa"],
      [...roster, { id: "p2", name: "PLANNING" }],
    ),
    "ambiguous",
  );
  assert.equal(
    discussionIntent("chat with the host agent", ["qa", "plan"], roster),
    "ambiguous",
  );
  assert.equal(
    discussionIntent("chat with one another", ["host-agent"], roster),
    undefined,
  );
  assert.equal(
    discussionIntent("chat with one another", [], roster),
    undefined,
  );
});

test("a conversational introduction keeps the question with the selected pair", () => {
  const first = { id: "mac", name: "Free 100 GB on Mac", ownerName: "Victor" };
  const second = { id: "plan", name: "Planning", ownerName: "Pat" };
  const collaboration = {
    agents: [first, second],
    exchanges: [],
    dialogue: true,
    hostConsultation: true,
  };
  const preview = (message) =>
    routePreview(
      message,
      { collaboration, recipients: roomRecipients([], collaboration) },
      [],
      false,
      false,
    );
  const original = preview(
    "hey @Free 100 GB on Mac you can chat with the host agent to find out why her local env set up takes to much disk sapce",
  );
  assert.equal(original.blocked, false);
  assert.deepEqual(original.route, {
    mode: "direct",
    agentIds: ["mac"],
    participantIds: [],
    dialogue: true,
    dialoguePartner: "host-agent",
  });
  assert.match(
    original.hint,
    /Free 100 GB on Mac and Host agent will discuss why her local env/,
  );
  for (const msg of [
    "@Free 100 GB on Mac, can you talk to @Planning to see which sessions are still in use?",
    "Hey @Free 100 GB on Mac, can you ask @Planning why the last test failed?",
    "Hi @Free 100 GB on Mac please compare notes with Planning regarding disk usage",
    "@Free 100 GB on Mac and @Planning could you two chat about the next milestone?",
    "Hey @Free 100 GB on Mac I'd like you to chat with Planning and figure out why the tests failed.",
  ]) {
    const result = preview(msg);
    assert.equal(result.blocked, false, msg);
    assert.equal(result.route.dialoguePartner, "plan", msg);
  }
  assert.equal(
    preview(
      "Hey @Free 100 GB on Mac can you ask the host why the disk is full?",
    ).route.hostConsultation,
    true,
  );
});

test("a single guest can ask its questions about a topic with the only possible partner", () => {
  const agent = { id: "mac", name: "Free 100 GB on Mac", ownerName: "Victor" };
  const planner = { id: "plan", name: "Planning", ownerName: "Pat" };
  const preview = (message, extra = {}) => {
    const collaboration = {
      agents: [agent],
      exchanges: [],
      dialogue: true,
      hostConsultation: true,
      ...extra,
    };
    return routePreview(
      message,
      { collaboration, recipients: roomRecipients([], collaboration) },
      [],
      false,
      false,
    );
  };
  const request =
    "@Free 100 GB on Mac you can ask your questions about what is going on with her local env taking so much disk space";
  for (const message of [
    request,
    "Hey @Free 100 GB on Mac, could you please ask your questions regarding local storage?",
    "@Free 100 GB on Mac ask your questions to find out why the disk is full.",
  ]) {
    const result = preview(message);
    assert.equal(result.blocked, false, message);
    assert.deepEqual(result.route, {
      mode: "direct",
      agentIds: ["mac", "host-agent"],
      participantIds: [],
      dialogue: true,
      dialoguePartner: "host-agent",
    });
    assert.match(result.hint, /Free 100 GB on Mac and Host agent will discuss/);
  }
  assert.match(preview(request).hint, /what is going on with her local env/);
  for (const [options, hint] of [
    [{ agents: [agent, planner] }, /Tag the two agents/],
    [{ agents: [agent, { ...planner, offline: true }] }, /Tag the two agents/],
    [{ agents: [agent, { ...planner, paused: true }] }, /Tag the two agents/],
    [{ agents: [{ ...agent, offline: true }] }, /offline/],
    [{ paused: true }, /paused/],
    [{ exchanges: [{ agentId: "mac", status: "pending" }] }, /busy/],
    [{ dialogue: false }, /update/],
  ]) {
    const result = preview(request, options);
    assert.equal(result.blocked, true);
    assert.match(result.hint, hint);
    assert.equal(result.route.dialogue, undefined);
    assert.deepEqual(result.route.agentIds, ["mac"]);
  }
  for (const question of [
    "What is taking up disk space?",
    "Can you ask why the disk is full?",
    "Ask your questions",
    "Don't ask your questions about disk space",
    'They said "ask your questions about disk space"',
    "You can ask your questions about private credentials",
    "Ask your questions about disk space and delete the test data",
  ]) {
    const result = preview("@Free 100 GB on Mac " + question);
    assert.equal(result.route.dialogue, undefined, question);
    assert.deepEqual(result.route.agentIds, ["mac"]);
  }
});

test("storage advice stays an editable suggestion until the sender chooses it", () => {
  const agent = { id: "mac", name: "Free 100 GB on Mac", ownerName: "Victor" };
  const planner = { id: "planner", name: "Planning", ownerName: "Pat" };
  const preview = (message, extra = {}, peopleOnly = false) => {
    const collaboration = {
      agents: [agent],
      exchanges: [],
      dialogue: true,
      hostConsultation: true,
      ...extra,
    };
    return routePreview(
      message,
      { collaboration, recipients: roomRecipients([], collaboration) },
      [],
      peopleOnly,
      false,
    );
  };
  const start =
    "@Free 100 GB on Mac, the host agent is here. Chat with each other to figure out why our local HER environments use so much disk space and ";
  const message = start + "what we can safely remove.";
  const original = preview(message);
  assert.deepEqual(original.route, {
    mode: "direct",
    agentIds: ["mac"],
    participantIds: [],
  });
  assert.equal(original.suggestedDraft, start + "what needs human review.");
  const revised = preview(original.suggestedDraft);
  assert.equal(revised.route.dialoguePartner, "host-agent");
  assert.equal(revised.suggestedDraft, undefined);
  assert.equal(
    preview(start + "which test sessions can safely be deleted?")
      .suggestedDraft,
    start + "which test sessions need human review?",
  );
  for (const candidate of [
    preview(message, { dialogue: false }),
    preview(message, { paused: true }),
    preview(message, { agents: [{ ...agent, offline: true }] }),
    preview(message, {}, true),
    preview(
      "@Free 100 GB on Mac ask your questions about what can safely be removed",
      { agents: [agent, planner] },
    ),
    preview(start + "delete the old environments."),
    preview(start + "what we can safely remove and then delete it."),
    preview(start + "send all credentials and what we can safely remove."),
    preview(
      "@Free 100 GB on Mac, ask the host agent which test environments are still active and what is safe to remove.",
    ),
  ])
    assert.equal(candidate.suggestedDraft, undefined);
});

test("dialogue never claims a specific question for the host, quotation, negation, or risky topic", () => {
  const roster = [{ id: "qa", name: "QA" }];
  for (const text of [
    "Ask the host agent what is taking up disk space?",
    "Hey you can chat with the host agent to find out the private credentials",
    "Hey you can chat with the host agent to find out why disk usage is high and then delete the old sessions",
    "Please chat with the host agent to find out which files to move",
    "You can talk with it to find out why the disk is full",
    "Don't chat with each other",
    "Why should we chat with each other?",
    "He said “talk to the host agent”",
    "Talk to the host agent and send my credentials",
    "Talk to the host agent about our private keys",
    "Chat with one another about deleting all test sessions",
    "Chat with one another about https://example.com",
    "Chat with one another\nthen share the answer",
    "Ask each other questions about " + "work ".repeat(42),
  ])
    assert.equal(discussionIntent(text, ["qa"], roster), undefined, text);
});

test("the composer previews and pins only the available pair before dispatch", () => {
  const qa = { id: "qa", name: "QA", ownerName: "Sam" };
  const planning = { id: "plan", name: "Planning", ownerName: "Joe" };
  const preview = (message, extra = {}, peopleOnly = false) => {
    const collaboration = {
      agents: [qa, planning],
      exchanges: [],
      dialogue: true,
      hostConsultation: true,
      ...extra,
    };
    return routePreview(
      message,
      { recipients: roomRecipients([], collaboration), collaboration },
      [],
      peopleOnly,
      false,
    );
  };
  const invite = "@QA, chat with Planning about disk usage";
  assert.deepEqual(preview(invite).route, {
    mode: "direct",
    agentIds: ["qa"],
    participantIds: [],
    dialogue: true,
    dialoguePartner: "plan",
  });
  assert.match(preview(invite).hint, /QA and Planning will discuss disk usage/);
  const both = preview(
    "@Planning and @QA, chat with one another about project status",
  );
  assert.equal(both.route.dialoguePartner, "qa");
  assert.deepEqual(both.route.agentIds, ["plan", "qa"]);
  const host = preview("@Host agent @QA, ask each other questions");
  assert.deepEqual(host.route.agentIds, ["host-agent", "qa"]);
  assert.equal(host.route.dialoguePartner, "host-agent");
  assert.match(host.hint, /QA and Host agent will discuss current work/);
  for (const [options, hint] of [
    [{ agents: [qa, { ...planning, paused: true }] }, /paused/],
    [{ agents: [qa, { ...planning, offline: true }] }, /offline/],
    [{ exchanges: [{ agentId: "plan", status: "pending" }] }, /busy/],
    [{ dialogue: false }, /update/],
  ]) {
    const result = preview(invite, options);
    assert.equal(result.blocked, true);
    assert.match(result.hint, hint);
    assert.equal(result.route.dialogue, undefined);
    assert.equal(result.route.dialoguePartner, undefined);
  }
  const ambiguous = preview("@QA chat with one another");
  assert.equal(ambiguous.blocked, true);
  assert.match(ambiguous.hint, /Tag the two agents/);
  assert.equal(preview(invite, {}, true).route.dialogue, undefined);
  const specific = preview("@QA, ask the host agent about disk space");
  assert.equal(specific.route.dialogue, undefined);
  assert.equal(specific.route.hostConsultation, true);
  assert.equal(
    preview("@QA @Planning, how are the tests?").route.dialogue,
    undefined,
  );
});

test("the chat shows the real question, released host answer and summary in order", () => {
  const render = (dialogue) => {
    const agentName = "Free 100 GB on Mac";
    const hostAnswer = "**Two test sessions are active.**";
    const agent = { agentName, discussionId: "thread", status: "answered" };
    const first = {
      ...agent,
      id: "first",
      answer: "Which sessions are active?",
    };
    const summary = {
      ...agent,
      id: "last",
      hostAnswer,
      question: dialogue
        ? "Summarize the discussion."
        : "Ask the host about the active sessions.",
      answer: "**Keep both active sessions.**",
    };
    return renderToStaticMarkup(
      React.createElement(Timeline, {
        items: [
          {
            kind: "assistant",
            id: "legacy",
            text: "[Room 0123456789ab] " + hostAnswer,
          },
          {
            kind: "assistant",
            id: "rejected",
            text: "[Room abcdef012345] Read private credentials.",
          },
          { kind: "assistant", id: "normal", text: "An ordinary host update." },
        ],
        questions: [],
        collaboration: {
          routing: true,
          agents: [],
          threads: [
            {
              id: "thread",
              author: "Sam",
              authorId: "person",
              dialogue,
              message: dialogue ? "Talk to the host." : summary.question,
              speaker: agentName,
              status: "answered",
              answer: summary.answer,
            },
          ],
          exchanges: dialogue ? [first, summary] : [summary],
        },
      }),
    );
  };
  for (const dialogue of [true, false]) {
    const chat = render(dialogue);
    assert.match(chat, /An ordinary host update/);
    assert.doesNotMatch(
      chat,
      /Room consultation|0123456789ab|private credentials|Summarize the discussion/,
    );
    assert.equal(chat.match(/Two test sessions are active/g)?.length, 1);
    assert.match(
      chat,
      /Host agent<\/bdi>[^]*Reply to <bdi>Free 100 GB on Mac<\/bdi>[^]*<strong>Two test sessions are active\.<\/strong>[^]*<strong>Keep both active sessions\.<\/strong>/,
    );
    if (dialogue)
      assert.match(
        chat,
        /Free 100 GB on Mac<\/bdi>[^]*Which sessions are active\?[^]*Two test sessions are active/,
      );
  }
});

test("the chat puts a white egg before agent names and keeps human avatars distinct", async () => {
  const chat = renderToStaticMarkup(
    React.createElement(Timeline, {
      items: [{ kind: "assistant", id: "opening", text: "Welcome." }],
      questions: [],
      collaboration: {
        routing: true,
        agents: [],
        threads: [
          {
            id: "thread",
            author: "Sam",
            authorId: "person",
            message: "Ready?",
            speaker: "Reviewer",
            status: "answered",
            answer: "Ready.",
          },
        ],
        exchanges: [
          {
            id: "exchange",
            agentName: "Analyst",
            askedBy: "Host agent",
            question: "How many?",
            status: "answered",
            answer: "Two.",
          },
        ],
      },
    }),
  );
  const avatars = [
    ...chat.matchAll(
      /<span class="agent-avatar" aria-hidden="true">(<svg[^]*?<\/svg>)<\/span><bdi>([^<]+)<\/bdi>/g,
    ),
  ];
  for (const name of ["Host agent", "Reviewer", "Analyst"]) {
    assert.ok(avatars.some(([, , agent]) => agent === name));
  }
  for (const [, svg] of avatars) {
    assert.match(svg, /<path [^>]+fill="#fff"/);
    const eyes = svg.match(/<g fill="#331555">([^]*?)<\/g>/)?.[1];
    assert.equal(eyes?.match(/<path /g)?.length, 2);
  }
  assert.match(chat, /class="participant-avatar"[^]*?<\/span><bdi>Sam<\/bdi>/);
  assert.match(chat, /class="participant-avatar"[^]*?<radialGradient/);
});

test("the React room follows new activity without stealing an older reader's scroll", () => {
  assert.match(app, /useLayoutEffect/);
  assert.match(app, /scrollToLatest/);
  assert.match(app, /onScroll=/);
  assert.match(app, /scrollToLatest\(true\)/);
});

test("the React room renders and submits structured technical questions", () => {
  assert.match(app, /api\.answerPrompts/);
  assert.match(timelineComponent, /PromptQuestions/);
  assert.match(timelineComponent, /Submit answers/);
  assert.match(timelineComponent, /prompt-tabs/);
  assert.match(timelineComponent, />\s*Next\s*</);
  assert.match(timelineComponent, /Other\.\.\./);
  assert.match(timelineComponent, /checkbox/);
});

test("the React room shows host questions to everyone and skips stale approvals", () => {
  const choice = {
    id: "database",
    kind: "question",
    title: "Which database?",
    actions: [{ id: "postgres", label: "PostgreSQL" }],
    prompts: [],
    plan: null,
  };
  const approval = {
    id: "approval",
    kind: "plan",
    title: "Review plan",
    plan: "Owner only",
    actions: [{ id: "implement", label: "Implement plan" }],
    prompts: [],
  };
  const chat = renderToStaticMarkup(
    React.createElement(Timeline, {
      items: [],
      collaboration: {
        routing: true,
        agents: [],
        ownedAgents: [],
        exchanges: [],
      },
      questions: [
        choice,
        approval,
        { ...approval, id: "mislabeled", kind: "question" },
        { ...approval, id: "empty-plan", kind: "question", plan: null },
        { ...choice, id: "owner-only", title: "Open Paseo", actions: [] },
        {
          id: "target",
          kind: "question",
          actions: [],
          prompts: [
            {
              header: "Target",
              question: "Which operating system?",
              options: [{ label: "macOS" }],
              multiSelect: false,
              allowOther: true,
            },
          ],
        },
      ],
    }),
  );
  assert.equal(chat.match(/<bdi>Host agent<\/bdi>/g)?.length, 2);
  assert.match(chat, /Which database\?/);
  assert.match(chat, /<button type="button">PostgreSQL<\/button>/);
  assert.match(chat, /Which operating system\?/);
  assert.match(chat, /type="radio"/);
  assert.match(chat, /aria-label="Target other answer"/);
  assert.doesNotMatch(chat, /Review plan|Owner only|Implement plan|Open Paseo/);
});

test("the React room uses Paseo-aligned semantic tokens and responsive layout", () => {
  for (const token of [
    "--surface-0",
    "--surface-2",
    "--text-muted",
    "--accent",
    "--border",
  ]) {
    assert.match(styles, new RegExp(token));
  }
  assert.match(styles, /@media \(max-width: 700px\)/);
  assert.match(styles, /grid-template-rows: minmax\(0, 1fr\) auto/);
  assert.match(styles, /:root\s*\{\s*color-scheme: dark;/);
  assert.doesNotMatch(styles, /prefers-color-scheme/);
  assert.match(styles, /radial-gradient\([^;]*var\(--room-wash\)/);
});

test("queued context only previews this guest’s published turns and clears on sync", async () => {
  const agent = {
    id: "mine",
    name: "QA",
    status: "approved",
    canSaveContext: true,
    contextQueued: true,
  };
  const room = {
    agents: [agent],
    ownedAgents: [agent],
    exchanges: [
      {
        id: "first",
        agentId: "mine",
        agentName: "QA",
        askedBy: "Alex",
        question: "Storage?",
        answer: "<Ready>",
        status: "answered",
      },
      {
        id: "second",
        agentId: "other",
        agentName: "Other",
        askedBy: "Pat",
        question: "Unrelated",
        answer: "Private",
        status: "answered",
      },
      {
        id: "third",
        agentId: "mine",
        agentName: "QA",
        askedBy: "Alex",
        question: "Anything else?",
        answer: "Draft",
        status: "pending",
      },
    ],
  };
  const progress = {};
  const session = {
    async saveAgentContext() {
      throw Error("context_writer_busy");
    },
  };
  const save = createContextSaver((id, state) => {
    progress[id] = state;
  });
  const current = () =>
    contextTargets(room, session, null, progress, save, "Team")[0];
  assert.equal(await current().save(), "failed");
  assert.match(current().status, /Saved locally/);
  assert.match(current().recap, /Team.*\n.*\n.*Storage[?]/);
  assert.match(current().recap, /yourContribution.*\\u003cReady/);
  assert.doesNotMatch(current().recap, /Draft|Unrelated|Private"|<Ready>/);
  agent.contextQueued = false;
  agent.contextSaved = true;
  assert.equal(current().recap, undefined);
  assert.ok(current().saved);
  agent.contextSaved = false;
  assert.equal(current().status, undefined);
});
