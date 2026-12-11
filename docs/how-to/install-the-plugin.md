---
sidebar_position: 1
---

# Install the Paseo plugin

The plugin adds the **Share session** action inside Paseo. It carries the
matching local room runtime from the same Git revision, so normal installation
does not require a separate checkout path or a `roomsPath` configuration file.

## Requirements

This revision requires Paseo 0.20.3 or a later 0.20.x release on both the daemon
and connected app. Newer minor releases require a compatibility review. Use
Node.js 22.16 or later if you build from source. Guests join rooms in their browser.

## Install in Paseo

1. [Download Paseo Rooms](https://github.com/Pyratzlabs/paseo-rooms/releases/latest/download/paseo-rooms.zip). Unzip the folder and move it somewhere permanent on the machine running Paseo. Keep the folder in place.
2. In **Settings → Plugins**, turn on **Enable plugins** if needed. Paste the absolute path of the folder containing `paseo-plugin.json` into **Plugin source**.
3. Select **Install plugin**. Open a session and choose **Share session**.

Only install releases you trust. Plugins run with the privileges of the account running Paseo.

## Upgrade from Share session

**Share session** checks for a newer stable release in the background. Select **What’s new** to see the release notes. Choose **Upgrade**, wait for the tab to reload, then select **Create share link** and **Copy link**. The tab preserves your room title and description. Reenter any unsaved private relay credentials after reload.

If people or agents are connected, **Upgrade when idle** waits until they disconnect and pending discussions finish. Rooms allows a minute for interrupted connections to recover. You can close the panel, keep sharing, or choose **Cancel upgrade** while it waits. Restarting the daemon cancels a queued upgrade. You can also skip an update. A failed release check does not block sharing.

An upgrade reloads the host. Saved invitations stay valid. Hosts with room recovery save recent shared discussions and agent approvals before a reload. Agents already connected to older hosts that lack recovery need to pair once more after upgrading. Restarting an agent’s own connector also requires fresh approval.

### Moving from an older plugin

Versions before 0.2.0 need one manual upgrade to gain the update button. Wait until everyone leaves your active rooms. In **Settings → Plugins**, check the existing Paseo Rooms folder. Back up that folder first. For a directory installation, copy the new archive’s `client` and `server` folders into that installation, keeping the existing root entry files and manifest. Choose **Reload** from the plugin’s menu. Do not install a second copy.

Saved encrypted invitations reconnect when the host returns. Very old links held only in memory must be recreated after reload. For a managed Git installation, use Paseo’s `paseo plugin update paseo-rooms` once and review the proposed revision.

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
its local token under the Paseo data directory. It starts on the first Share
session use and is stopped when the plugin reloads, is disabled or updated, or
when the Paseo daemon shuts down—there is no separate service to install.

The hosted Pyratz Labs relay at `https://paseo-rooms.pyratz.com` allows public registration: no registration key
is needed. Keep **Automatic discovery** selected in the Share session panel.
A private relay may require a key from its operator; enter it in the panel or
configure `PASEO_ROOMS_RELAY_KEY` in the Paseo daemon's environment. For a
custom default relay, set `PASEO_ROOMS_PUBLIC_URL` and
`PASEO_ROOMS_RELAY_URL`, with a key only when that relay requires one.

New public-room links use `https://pyratzlabs.github.io/paseo-rooms`, a GitHub Pages
client that connects to the public relay. `PASEO_ROOMS_CLIENT_URL` overrides
only the browser client origin placed in newly created links, for example for a
separately hosted static client. The relay stays at `PASEO_ROOMS_PUBLIC_URL`.
The Share session panel can also choose client and relay destinations per new
link; see [Choose a room client and relay](choose-a-client-and-relay).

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

Changes to default origins apply to new links. An explicitly saved relay or
client in Advanced settings remains selected until you change it.
