import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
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

test("the three app choices open the right local picker or Paseo and keep alternatives under Setup help", async () => {
  const link = await readFile(
    new URL("../web/src/components/RoomLink.tsx", import.meta.url),
    "utf8",
  );
  assert.match(link, /Install for Mac/);
  assert.match(link, /const apps = \["Paseo", "ChatGPT", "Claude"\] as const/);
  assert.match(link, /ChatGPT: \{ provider: "codex"/);
  assert.match(link, /Claude: \{ provider: "claude"/);
  assert.match(link, /app === "Paseo"\) return;/);
  assert.match(
    link,
    /if \(!macDownload && !installed\) return;[\s\S]*?prepareLaunch\(/,
  );
  assert.match(link, /selectApp\(selected, true\)[\s\S]*?Open Agent controls/);
  assert.match(
    link,
    /!quick && \(\s*<DirectConnection app=\{selected\} invite=\{invite\} expanded/,
  );
  assert.match(link, /sessions\[app\]\.provider/);
  assert.match(link, /prepareLaunch\([\s\S]*?window\.location\.assign\(url\)/);
  assert.match(link, /<strong>Join room<\/strong>/);
  assert.match(link, /<summary>Setup help<\/summary>[\s\S]+?<LiveCodex/);
  assert.match(link, /Manual Codex setup<\/summary>\s*<LiveCodex/);
  assert.match(
    link,
    /<details className="connector-install" key=\{[^}]+\}>\s*<summary>[^<]+<\/summary>\s*<ChatBriefForm/,
  );
  assert.match(
    link,
    /const codexCommand = "node ~\/Downloads\/paseo-rooms-connector\.cjs --codex";/,
  );
  assert.match(link, /onClick=\{\(\) => void copy\(codexCommand\)\}/);
  assert.match(link, /Regular ChatGPT chats won’t appear/);
  assert.match(link, /Ask Codex[\s\S]*?Send to room/);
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
  assert.match(timeline, /permission_requested/);
  assert.match(timeline, /The agent needs the host to respond in Paseo/);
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
    /persistSecureRoomIdentity\(invite, name, resumeSecret\.current\)/,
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

test("the chat puts a white egg before agent names and keeps human avatars distinct", async () => {
  const bundle = await build({
    entryPoints: [
      new URL("../web/src/components/Timeline.tsx", import.meta.url).pathname,
    ],
    bundle: true,
    platform: "node",
    write: false,
    format: "cjs",
    loader: { ".svg": "dataurl" },
    external: ["react", "react/*", "react-dom/*", "mermaid", "dompurify"],
  });
  const module = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
    createRequire(import.meta.url),
    module,
    module.exports,
  );
  const chat = renderToStaticMarkup(
    React.createElement(module.exports.Timeline, {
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

test("the React room renders and submits structured plan-mode questions", () => {
  assert.match(app, /api\.answerPrompts/);
  assert.match(timelineComponent, /PromptQuestions/);
  assert.match(timelineComponent, /Submit answers/);
  assert.match(timelineComponent, /prompt-tabs/);
  assert.match(timelineComponent, />\s*Next\s*</);
  assert.match(timelineComponent, /Other\.\.\./);
  assert.match(timelineComponent, /checkbox/);
});

test("the React room renders scoped plan acceptance separately from questions", () => {
  assert.match(timelineComponent, /PlanApproval/);
  assert.match(timelineComponent, /How would you like to proceed/);
  assert.match(timelineComponent, /plan-implement/);
  assert.match(timelineComponent, /plan-reject/);
  assert.match(styles, /\.plan-approval/);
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
