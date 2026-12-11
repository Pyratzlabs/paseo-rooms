# paseo-rooms

Share an existing Paseo coding-agent session with teammates or clients through
one invitation link. Browser participants can follow the live conversation,
send messages and images, and answer supported questions while the host keeps
the Paseo connection and workspace on their machine.

- [Product](https://paseo-rooms.pyratz.com/)
- [Documentation](https://paseo-rooms.pyratz.com/docs/)
- [Bring a teammate’s agent into a room](docs/tutorials/share-your-first-room.md#bring-a-second-agent)
- [Connect a ChatGPT, Claude, or Codex chat](docs/how-to/bring-an-external-agent.md)
- [Self-host the relay and frontend](docs/how-to/run-your-own-relay.md)
- [Article draft and shared figures](articles/README.md)

New rooms use encrypted browser-to-host channels through the relay. The client
JavaScript must come from a trusted origin, and an invite grants meaningful
conversation authority: participants can influence the agent's host-side tool
use. Read [Security and privacy](docs/explanation/security-and-privacy.md).

This monorepo keeps the deployed relay/web application and the companion Paseo
desktop plugin versioned and verified together:

- [`apps/relay-web`](apps/relay-web) — local room server, public relay, and
  browser UI. The VPS owns the landing page and browser bundle; laptops retain
  the live, room-specific Paseo authority.
- [`apps/paseo-plugin`](apps/paseo-plugin) — the desktop **Share session**
  extension that starts the local room server and manages its share links.

See [docs/design.md](docs/design.md) for the architecture, the Paseo APIs used,
plugin-system findings, and the security model.

## Prerequisites

- A running Paseo daemon (desktop app or `paseo` CLI) on
  `ws://127.0.0.1:6767/ws` (override with `PASEO_URL`, and `PASEO_PASSWORD` if
  your daemon requires it).
- Node.js 22.16 or later.

## Run the demo

```bash
npm install
npm start                       # room server on http://localhost:3000
```

In a second terminal, pick an agent and mint a share link:

```bash
npm run share                   # lists your recent agents
npm run share -- <agent-id>     # id prefix is enough; prints the share URL
```

Then:

1. Open the printed `http://localhost:3000/r/<token>` in your browser.
2. Open the same URL in an incognito window (your "collaborator").
3. Both windows show the agent's existing history; enter different names and
   chat — messages are attributed as `[Name]` and go to the same Paseo agent,
   and replies stream to both windows. Reloading restores history from Paseo.

## Web frontend

The shared room is a React + TypeScript client built with Vite from
`apps/relay-web/web/`.
`npm start` builds it before starting the room server; use `npm run dev:web`
for frontend-only development and `npm run build:web` for a production build.
Vite's hashed assets are served by the public relay as `/assets/...`. They
include the room UI and the downloadable guest connector. Conversation data and actions remain capability-scoped at
`/api/rooms/<token>/...` and the room WebSocket. The generated
`apps/relay-web/public/room.html` and its matching assets come from
`apps/relay-web/web/`. Run `npm run build:docs` and `npm run build:web`
before running the standalone relay or its static asset tests.

## Test

With the daemon and the room server running:

```bash
npm run e2e
```

This creates a throwaway agent (Haiku by default, `E2E_PROVIDER`/`E2E_CWD` to
override), shares it, simulates two browsers over the public API/WebSocket, and
asserts the full PoC contract: history on join, live fan-out both ways, both
messages landing on the same agent timeline, reload-restores-history, invalid
tokens rejected, client-supplied `agent_id` ignored, agent id never exposed.
The agent is archived afterwards. `npm run typecheck` type-checks the code.

## Continuous integration

The official [GitHub repository](https://github.com/Pyratzlabs/paseo-rooms) runs
quality/build checks, relay and room tests, plugin distribution verification,
and Pages artifact checks on pull requests and main-branch updates. Development
and pull requests now use GitHub exclusively.

GitHub Pages publishes the independent browser client after the main-branch
checks pass. The relay VPS is a separate deployment; its legacy configuration
is retained as an operator reference, and its secrets are not part of the
Pages workflow.

## State

- Encrypted invitations survive host restarts in the host account’s private
  `data/secure-rooms/` directory. They stay valid until revoked. The timeline
  lives in Paseo. The host saves a bounded, encrypted record of recent shared
  discussions, participant identities and approved agents next to the invitation.
  Live sockets, room images and each connector’s private context stay in memory.
- `data/admin-token` is the local credential used to create rooms. It is never
  part of a participant's invitation.
- `data/rooms.json` belongs to the legacy HTTP-room workflow, not v2 room storage.

## Plugin

The Paseo plugin that adds a **Share session** action to the agent context
lives in [`apps/paseo-plugin`](apps/paseo-plugin). It boots the local room
server if it is not running, then mints a share URL for the focused agent.

[Install the desktop release](docs/how-to/install-the-plugin.md) for a prebuilt
copy. From version 0.2.0, **Share session** offers release notes and an upgrade
button when a newer stable build is available. You can defer it until rooms are idle.

For development, prepare the plugin from this checkout root and install it:

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:plugin-distribution
paseo plugin install "$PWD"
paseo plugin ls paseo-rooms
```

After editing the plugin sources, run `npm run build:plugin` and
`paseo plugin reload paseo-rooms`.

This revision requires Paseo 0.20.3 or a later 0.20.x release on both the daemon
and connected app. Newer minor releases require a compatibility review. The plugin declares its supported version range and builds separate
client/server bundles from the
monorepo sources. Check the command that will install the
plugin—not merely an older shell alias—with:

```bash
paseo --version
```

Paseo validates and compiles the prepared checkout before activation. The
plugin runs the matching local room runtime in its own process, with no
checkout-path setting, detached process, or systemd unit required. The
first visit to **Share session** starts the loopback listener. When invitations
exist, the plugin also starts it on activation and restores their relay routes.
Plugin reload, disable, update, and daemon shutdown close the old listener.

## GitHub Pages

The independent room client uses `https://pyratzlabs.github.io/paseo-rooms/`.
`npm run test:pages` builds and validates the project-path SPA and its deep-link
fallback. The GitHub CI workflow publishes it only after all main-branch checks
pass. See [Pages setup and migration](docs/how-to/publish-github-pages.md).
