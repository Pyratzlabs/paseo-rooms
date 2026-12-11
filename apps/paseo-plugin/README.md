# Paseo Rooms plugin

The **Share session** Paseo extension and its laptop-side room runtime are
distributed together from the repository root. The root `paseo-plugin.json`
declares how to prepare the monorepo for managed installations.

## Install

This revision requires Paseo 0.20.3 or a later 0.20.x release on both the daemon
and connected app. Newer minor releases require a compatibility review. Build
from a trusted local checkout before installing:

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
or timed-out connection closes the listener so sharing can be retried. No
checkout path, detached child process, or `roomsPath` configuration is required.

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
