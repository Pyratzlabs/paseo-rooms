# Paseo Rooms plugin

The **Share session** Paseo extension and its laptop-side room runtime are
distributed together from the repository root. The root `paseo-plugin.json`
declares how to prepare the monorepo for managed installations.

## What the plugin does in 0.3.8

The [room walkthrough](../../docs/tutorials/share-your-first-room.md) covers
host names, invitations, agent pairing and returning to a private chat.
For the inline CLI picker, choose **Advanced settings → Open room with →
Pyratz Labs** with the hosted Pyratz Labs relay and copy that room link.

- The plugin shares the selected session's history and live activity. Revoke
  its links before continuing with confidential work.
- Automatic host replies require a signed-in `codex` or `claude` executable
  available to the daemon process, matching the session provider. Check this
  first if a room opens but the host cannot reply in chat-only mode.
- Any teammate can answer supported information questions from the linked
  task. This can resume work under its existing permissions. Plan decisions
  and tool approvals stay in Paseo.
- [Room quotes](room-transcript.server.ts) appear in the original host timeline.
  [Saved room notes](room-notes.server.ts) support private recall when the
  provider exposes plugin tools. Guest agents have their own
  [context controls](../../docs/how-to/bring-an-external-agent.md#continue-in-your-original-chat).

Upgrading from 0.3.7? Refresh the room and reconnect Codex guests with
**Copy command** after updating the host. A locked chat can now show
**Saved locally** while the connector retries. See [Codex recovery](../../docs/how-to/bring-an-external-agent.md#if-codex-has-the-chat-open)
for **Copy recap** and private backups on the guest computer.

## Install

For regular use, [install the prebuilt release](../../docs/how-to/install-the-plugin.md#install-in-paseo).
If your plugin stopped loading after moving to Paseo 0.21.1, follow the [one-time update guide](../../docs/how-to/install-the-plugin.md#moving-from-an-older-plugin).
**Share session** offers subsequent compatible upgrades and release notes.

The daemon and connected app must each run Paseo 0.21.1 or a 0.20.x release
from 0.20.3 onward. Build from a trusted local checkout before installing.

```sh
cd /path/to/paseo-rooms
paseo --version
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:plugin-distribution
paseo plugin install "$PWD"
paseo plugin ls paseo-rooms
```

The plugin owns the room server in its daemon-side process. It starts one
loopback listener on demand, waits up to 10 seconds for its daemon connection,
keeps the admin token server-side, and closes the listener when Paseo reloads, updates, disables, or shuts down the plugin. A failed
or timed-out connection closes the listener so sharing can be retried.

After changing that checkout, run `npm run build:plugin` and
`paseo plugin reload paseo-rooms`.

## Runtime settings

The plugin uses an OS-assigned free loopback port by default (`PASEO_ROOMS_PORT=0`),
so it does not reserve a development port such as `3000`. Set `PASEO_ROOMS_PORT`
to a number from `1` to `65535` to require a fixed port; an occupied override
reports an error rather than silently choosing another port. Public share URLs
are independent of this internal port. The standalone `npm start` demo still
defaults to port `3000`.

`PASEO_HOME` chooses the parent data directory; the room runtime stores its local state in
`$PASEO_HOME/paseo-rooms` (or `~/.paseo/paseo-rooms`).

The hosted Pyratz Labs relay uses open registration: no registration key is
needed. Keep **Automatic discovery** selected in the Share session widget.
For a private relay, enter its operator's key in that widget or set
`PASEO_ROOMS_RELAY_KEY` in the Paseo daemon's environment. The key authorizes
this laptop to register rooms; it is never bundled with the plugin or stored
in Git. The local room listener can start without a default key. New default links use
`https://pyratzlabs.github.io/paseo-rooms`, the independently deployed browser
client, and connect to the relay at `https://paseo-rooms.pyratz.com`.
For a private relay, set `PASEO_ROOMS_PUBLIC_URL` and
`PASEO_ROOMS_RELAY_URL`; its own client remains the default. Set
`PASEO_ROOMS_CLIENT_URL` to use any separately hosted client instead. These are
runtime credentials/settings, not installation paths.

Existing installations can keep their key in `~/.config/paseo-rooms.env`
(`$XDG_CONFIG_HOME/paseo-rooms.env` when set). If no relay key is supplied in
the daemon environment, the plugin reads `RELAY_KEY` from that file only when
its `RELAY_URL` matches the configured host endpoint exactly. Other settings
in the file are not imported, and the key never goes to the browser. The file
is parsed as dotenv data, not executed as a shell script.

## Updates and debugging

The Share panel checks the official GitHub release feed at most hourly per
host during normal operation. An upgrade rechecks the approved SHA-256 digest
and exact revision. A short-lived helper runs the local Paseo CLI so it can
finish when the old plugin process exits. For a directory installation, only
the two generated bundles and their hash record change. The helper refuses
edited bundles and attempts to restore the previous files if activation fails.
For official managed Git installations it requests the exact commit from
Paseo’s updater. Rebuilds from a checkout replace downloaded bundles.

For a release, bump `apps/paseo-plugin/release.json` and verify the clean commit.
Run `node apps/paseo-plugin/package-release.mjs /tmp/paseo-rooms-plugin.json`.
The original JSON supports directory installations with the 0.20.x manifest.
The second file, `paseo-rooms-plugin-v2.json`, matches the expanded manifest
in the ZIP. Both use the same source revision and release version.
Publish both JSON files and the matching prebuilt ZIP in the latest stable
`rooms-vX.Y.Z` release with the full Git SHA as the GitHub target and a short,
plain-text description for **What’s new**. The JSON is executable code. Allow
only trusted release publishers to create or alter release assets.

```sh
paseo plugin ls paseo-rooms
paseo plugin logs paseo-rooms
```

Git plugin code and its manifest preparation commands are trusted, unsandboxed
code on the daemon host. Install only revisions you trust. On activation the plugin restores saved invitations from the host account’s
`paseo-rooms/secure-rooms/` data directory, including after a plugin update.
Guests can reopen the same complete link when the host is online. Private relays
need a saved or configured host registration key to reconnect automatically.

## Development build

`npm run build:plugin` at the repository root bundles this workspace's
`index.client.tsx` and `index.server.ts` into ignored `client/plugin.js` and
`server/plugin.js` artifacts. The root runtime entries load those artifacts.
This preserves the monorepo layout while satisfying Paseo's directory
boundaries; the browser bundle never contains the local room server.
Directory installs and reloads use the current build output. Edit the workspace
sources and regenerate the bundles before reloading.
