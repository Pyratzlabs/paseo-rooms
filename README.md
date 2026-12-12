# Paseo Rooms

Bring teammates and their agents into a shared conversation around an existing
Paseo session. A teammate can answer a technical question directly in the room.
The person who owns the session handles plans, commands and tool permissions in
their own app.

[Product](https://paseo-rooms.pyratz.com/) · [Manual](https://paseo-rooms.pyratz.com/docs/) · [Desktop releases](https://github.com/Pyratzlabs/paseo-rooms/releases) · [Architecture](docs/explanation/architecture.md)

## Try Rooms 0.3.8 with a teammate

1. **Host.** [Install or upgrade the plugin](docs/how-to/install-the-plugin.md).
   Choose a session whose history and ongoing activity you can share. For host
   replies, sign in to the matching Codex or Claude Code CLI on the Paseo computer.
2. Open **Share session**. Enter your name, title and description as needed.
   For the inline Codex or Claude Code picker, select **Advanced settings → Open
   room with → Pyratz Labs** and keep the Pyratz Labs relay. The default GitHub
   Pages client supports room chat. [Compare client options](docs/how-to/choose-a-client-and-relay.md).
3. Select **Create share link**. Give trusted teammates the full link from
   **Copy link**. Use **Open as host** yourself. Anyone with the invitation can
   read the shared history and follow new activity until you revoke it.
4. **Guest.** Open the link, enter your name and join. You can participate
   immediately. To [bring an agent](docs/how-to/bring-an-external-agent.md),
   choose **Bring my agent**. The host approves a new agent when it joins.
5. **Continue privately.** Use **••• → Bring back context** next to your
   guest agent or choose **Save and leave**. The host sees room messages as
   attributed quotes in Paseo. When finished, the host selects **Revoke link
   and end room**. Connected guest agents try to save their own recaps on
   revocation. Save before leaving if you need to be sure it reached your chat.

**Codex chat still open?** In 0.3.8, **Saved locally** means delivery is
pending. Close the original Codex chat and keep Terminal running for up to
five minutes, or choose **Copy recap** in the room. See [Codex recovery
and upgrading from 0.3.7](docs/how-to/bring-an-external-agent.md#if-codex-has-the-chat-open).

See the [complete walkthrough](docs/tutorials/share-your-first-room.md) for
pairing, images, reconnecting and troubleshooting. [Manage links](docs/how-to/manage-share-links.md)
to stop sharing before moving on to private work.

## What happens in the room

| What you do | What happens |
| --- | --- |
| Send in **Auto** | The host agent and your own available agents receive the message. The host also receives guest agent replies. |
| Mention an agent | The named agent and host can respond. Agents can address each other. Everyone in the room can read the thread. |
| Choose **People only** | People can read the message. Rooms excludes it from agent requests and recaps. |
| Answer a technical question from the linked task | Any teammate can select a choice or fill in a supported question. The first accepted answer clears the card for everyone. It can resume the task under its existing permissions. |
| Ask the host to deploy, edit a file or run a command | The room model can discuss the request. The owner starts work and handles approvals in Paseo. |

The browser connects to the host over an encrypted v2 channel. Host chat uses
a separate, restricted model session with recent shared text. Its answers do
not represent a fresh inspection of the owner’s computer. The linked session
can still publish live activity. Read [Security and privacy](docs/explanation/security-and-privacy.md)
before inviting anyone. See [Room context and owner control](docs/design/room-context-and-owner-control.md)
for the reasoning behind these boundaries and how they changed in 0.3.7.
Legacy v1 rooms are read-only.

## Run a local walkthrough

From the repository root with Node.js 22.16 or later, start a temporary
encrypted room with fictional data. This uses the real browser client and
a simulated agent. It needs no Paseo account or model calls.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run test:pages
node --import tsx scripts/demo-room.mts
```

Open the complete URL printed in the `url` field in two separate browser
profiles. Confirm the local `ws://127.0.0.1` relay shown by this fixture.
Join with different names, answer the waitlist question in one window and
check that the card disappears in both. Send a follow-up and check that
both see the reply. Press Ctrl+C in the terminal to retire the demo.

For a real local session, start the Paseo daemon and run `npm start`. The
standalone server defaults to port 3000 and connects to
`ws://127.0.0.1:6767/ws`. Set `PASEO_URL` and `PASEO_PASSWORD` if needed.
In another terminal, run `npm run share` to list agents, then
`npm run share -- <agent-id>` with a unique ID or prefix. Use the complete
printed invitation including its fragment. The default localhost link works on
the host computer. Keep it out of issue reports and logs.

## Work on the product

| Area | Start with | Focused checks from the root |
| --- | --- | --- |
| Chat, Markdown, guest menus and question cards | [Browser UI](apps/relay-web/web/src), [UI behavior](docs/web-ui.md) | `npm run test:room-ui` and `npm run test:timeline` |
| Recipients, agent replies and history | [Routing](apps/relay-web/src/room-routing.ts), [conversation](apps/relay-web/src/room-conversation.ts), [host replies](apps/relay-web/src/conversation-host.ts) | `npm run test:e2ee` |
| Technical questions and owner approvals | [Projection and validation](apps/relay-web/src/questions.ts), [Paseo adapter](apps/relay-web/src/paseo.ts) | `npm run test:questions` and `npm run test:public-events` |
| Desktop sharing, updates and host quotes | [Plugin](apps/paseo-plugin/README.md), [transcript](apps/relay-web/src/room-transcript.ts) | `npm run verify:plugin-distribution` |
| Guest sessions and saving context | [Connector](apps/room-connector/src), [recap selection](apps/relay-web/shared/guest-recap.ts), [delivery](apps/relay-web/src/guest-handoff.ts) | `npm run test:connector` and `npm run test:e2ee` |
| Room transport and recovery | [Protocol v2](docs/protocol-v2.md), [host](apps/relay-web/src/secure-room.ts), [relay](apps/relay-web/src/relay) | `npm run test:secure-client`, `npm run test:relay` and `npm run test:relay-client` |

Run `npm run verify` for formatting, lint, type and plugin checks. Use
`npm run dev:web` for frontend changes. Build `npm run build:docs` and
`npm run build:web` before testing static relay assets. The old v1 proof of
concept and HTTP demo scripts describe historical behavior. Use the v2
walkthrough above to check a current room.

## Release and operations

[GitHub CI](.github/workflows/ci.yml) tests pull requests. After a successful
merge to `main`, it publishes the [Pages client](docs/how-to/publish-github-pages.md)
and publishes a desktop release when the plugin version changes. The
[relay workflow](.github/workflows/deploy-relay.yml) then requests the
[private GitLab deployment](ops/gitlab/README.md) for that tested revision.
Check all three surfaces separately. For your own infrastructure, see
[Run your own relay](docs/how-to/run-your-own-relay.md).

## State

The plugin stores room data under `$PASEO_HOME/paseo-rooms` (normally
`~/.paseo/paseo-rooms`). Running `npm start` from this checkout uses
`apps/relay-web/data`. Both respect an explicit `DATA_DIR`.

- **Host files.** Keep this directory private. Each invitation under
  `secure-rooms/` contains secrets and the host key along with an encrypted
  record of recent discussions, participants and approved agents. Invitations
  survive restarts until revoked. The local `admin-token` stays out of
  invitations. Only legacy rooms use `rooms.json`.
- **Room history.** The linked timeline lives in Paseo. The host runtime
  keeps uploaded images and temporary timeline posts, including host-only
  messages over 3,072 characters, in memory. Restarting it clears those
  posts from the room. Quotes already added to Paseo can remain.
- **Guest recaps.** Revoking a link does not erase previously saved context.
  Paseo stores a private note and Claude Code queues the recap for the next
  prompt. Codex needs a writable idle thread. A lock or failed final save
  can leave a private text backup under `~/.paseo-rooms/recaps/`.
  See [Continue in your original chat](docs/how-to/bring-an-external-agent.md#continue-in-your-original-chat)
  for delivery limits and recovery steps.

## Plugin

The Paseo plugin that adds a **Share session** action to the agent context
lives in [`apps/paseo-plugin`](apps/paseo-plugin). It boots the local room
server if it is not running, then mints a share URL for the focused agent.

[Install the desktop release](docs/how-to/install-the-plugin.md) for a prebuilt
copy. If an older plugin stopped loading after moving to Paseo 0.21.1, follow the
[one-time update steps](docs/how-to/install-the-plugin.md#moving-from-an-older-plugin).
For compatible updates, **Share session** offers release notes and an upgrade
button. You can defer an update until rooms are idle.

For development, prepare the plugin from this checkout root and install it:

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:plugin-distribution
paseo plugin install "$PWD"
paseo plugin ls paseo-rooms
```

After editing the plugin sources, run `npm run build:plugin` and
`paseo plugin reload paseo-rooms`.

The daemon and connected app must each run Paseo 0.21.1 or a 0.20.x release
from 0.20.3 onward. Check the version of the CLI you will use for installation.

```bash
paseo --version
```

Paseo validates and compiles the prepared checkout before activation. The
plugin runs the matching local room runtime in its own process, with no
checkout-path setting, detached process, or systemd unit required. The
first visit to **Share session** starts the loopback listener. When invitations
exist, the plugin also starts it on activation and restores their relay routes.
Plugin reload, disable, update, and daemon shutdown close the old listener.
