---
sidebar_position: 1
---

# Install the Paseo plugin

The plugin adds the **Share session** action inside Paseo. It carries the
matching local room runtime from the same Git revision, so normal installation
does not require a separate checkout path or a `roomsPath` configuration file.

## Requirements

The daemon and connected app must each run **Paseo 0.21.1** or a **0.20.x release from 0.20.3 onward**. Guests join rooms in their browser. Building from source requires Node.js 22.16 or later.

For automatic host replies, open a Codex or Claude session and sign in to the matching Codex or Claude Code CLI on the machine running the Paseo daemon. Rooms uses a separate, restricted session for chat. People can still chat if the CLI or provider is unavailable.

## Install in Paseo

1. [Download Paseo Rooms](https://github.com/Pyratzlabs/paseo-rooms/releases/latest/download/paseo-rooms.zip). Unzip the folder and move it somewhere permanent on the machine running Paseo. Keep the folder in place.
2. In **Settings → Plugins**, turn on **Enable plugins** if needed. Paste the absolute path of the folder containing `paseo-plugin.json` into **Plugin source**.
3. Select **Install plugin**. Open a session and choose **Share session**.

Only install releases you trust. Plugins run with the privileges of the account running Paseo.

## Upgrade from Share session

If **Share session** disappeared after moving to Paseo 0.21.1, use the [one-time update steps](#moving-from-an-older-plugin). Running 0.20.x installations with an **Upgrade** button can update directly in Paseo.

**Share session** checks for a newer stable release in the background. Select **What’s new** to see the release notes. Choose **Upgrade**, wait for the tab to reload, then select **Create share link** and **Copy link**. The tab preserves your name, room title and description. Reenter any unsaved private relay credentials after reload.

If people or agents are connected, **Upgrade when idle** waits until they disconnect and pending discussions finish. Rooms allows a minute for interrupted connections to recover. You can close the panel, keep sharing, or choose **Cancel upgrade** while it waits. Restarting the daemon cancels a queued upgrade. You can also skip an update. A failed release check does not block sharing.

An upgrade reloads the host. Saved invitations stay valid. Hosts with room recovery save recent shared discussions and agent approvals before a reload. Agents already connected to older hosts that lack recovery need to pair once more after upgrading. Restarting an agent’s own connector also requires fresh approval.

### Moving from an older plugin

Rooms 0.3.1 adds support for Paseo 0.21.1. In-app directory updates preserve the installed manifest. If your installation still has the 0.20.x manifest, replace it once when moving to Paseo 0.21.1. These steps also work for versions before Rooms 0.2.0 without an **Upgrade** button.

For an installation from a ZIP file, wait until your rooms are idle.

1. In **Settings → Plugins**, find the Paseo Rooms folder and back it up.
2. [Download the latest ZIP](https://github.com/Pyratzlabs/paseo-rooms/releases/latest/download/paseo-rooms.zip). Unzip it and copy the full contents of the extracted folder into the existing plugin folder. Replace `paseo-plugin.json` as well as the `client` and `server` folders.
3. Choose **Reload** from the plugin’s menu and check that **Share session** appears in an agent session.

For a managed Git installation, use `paseo plugin update paseo-rooms` once and review the proposed revision. For a local checkout, [rebuild the plugin](#update-an-existing-directory-installation).

Saved encrypted invitations reconnect when the host returns. Very old links held only in memory must be recreated after reload.

## Install from a local checkout

Clone a trusted revision, then install the root plugin on the machine that runs the Paseo daemon:

```bash
git clone https://github.com/Pyratzlabs/paseo-rooms.git ~/paseo-rooms
```

Build from the checkout before installing it. Paseo uses the manifest's build
commands for managed installations, and directory installations use the bundles
already present in the checkout.

```bash
cd "$HOME/paseo-rooms"
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:plugin-distribution
paseo plugin install "$PWD"
paseo plugin ls paseo-rooms
```

Paseo validates and activates the prepared plugin. After changing the checkout,
run `npm run build:plugin` and `paseo plugin reload paseo-rooms`.

## Verify

Open an agent in Paseo and select **Share session**. Creating a link should start the room server when necessary and return a public room URL.

If it cannot start, inspect the plugin server logs with `paseo plugin logs
paseo-rooms`. The local runtime listens only on loopback by default and stores
its local token under the Paseo data directory. It starts automatically to restore saved invitations or on demand when you use the plugin. Reloading, disabling or updating the plugin or shutting down Paseo stops the runtime.

The hosted Pyratz Labs relay at `https://paseo-rooms.pyratz.com` allows public registration: no registration key
is needed. Keep **Automatic discovery** selected in the Share session panel.
A private relay may require a key from its operator; enter it in the panel or
configure `PASEO_ROOMS_RELAY_KEY` in the Paseo daemon's environment. For a
custom default relay, set `PASEO_ROOMS_PUBLIC_URL` and
`PASEO_ROOMS_RELAY_URL`, with a key only when that relay requires one.

By default, links in **Share session** open the GitHub Pages client at `https://pyratzlabs.github.io/paseo-rooms`. For the in-room Codex or Claude Code picker, select **Advanced settings → Open room with → Pyratz Labs** and use the Pyratz Labs relay. See [Choose a room client and relay](choose-a-client-and-relay). The server’s `PASEO_ROOMS_CLIENT_URL` controls its default client URL independently of the relay. The panel uses its selected client when copying links.

## Update an existing directory installation

```bash
git -C "$HOME/paseo-rooms" pull --ff-only
(cd "$HOME/paseo-rooms" && npm ci --ignore-scripts --no-audit --no-fund && npm run verify:plugin-distribution)
paseo plugin reload paseo-rooms
```

Keep using the directory shown by `paseo plugin ls`; adjust the path above if
you installed elsewhere. Do not install the same plugin ID again to update it.
Prepare dependencies and matching distribution bundles before reloading a
changed directory checkout. Reloading temporarily stops the local room runtime.
Rebuilding from an older source checkout replaces any newer downloaded bundles.

The panel remembers the client and relay you choose in **Advanced settings**.
