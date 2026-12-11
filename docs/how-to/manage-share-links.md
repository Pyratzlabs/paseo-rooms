---
sidebar_position: 2
---

# Manage share links

## Create a separate link per session

Create links from the relevant agent's **Share session** panel. A link identifies one room and one host-side Paseo session; it is not a global user account.

Enter an optional **Room title** and **Description** before you create the link. Guests see these details in the room header after joining. If you leave the title blank, the room uses the Paseo session title. Each link has its own details.

## Revoke access

Choose **Revoke link** in the same panel. Revocation removes the room from the host, unregisters its route from the relay, and disconnects participants. A revoked invitation cannot reconnect. Ask the host for a new link to rejoin.

## Treat links as secrets

The v2 URL includes an invite secret in its fragment. Browsers do not send URL fragments in HTTP requests, but anyone who receives the complete URL can join. Do not paste links into public tickets, logs, or screenshots. Create a new link rather than forwarding an old one.

## Understand restarts

Encrypted rooms are intentionally in-memory. Restarting the local room server or laptop invalidates their links. This limits the lifetime of transport keys and avoids persisting conversation access material.

## Recover from a network outage

Losing internet does not delete rooms while the local room server remains running. The host reconnects automatically and registers its existing rooms again, preserving their links. If relay heartbeats stop arriving for 90 seconds, the host terminates the stale connection and starts reconnecting. Failed attempts retry with backoff, up to 30–45 seconds between attempts; connection setup also times out after 90 seconds. These timers run only while the host process is running and scheduled.

Reloading the same browser tab reuses the room invitation and your accepted display name. A custom relay still asks for confirmation. For a new tab, use the complete link from the host. If the browser loses its connection, it retries automatically while the tab is open. Restarting Paseo or the room runtime ends the in-memory rooms and requires new links.
