---
sidebar_position: 2
---

# Manage share links

## Create a separate link per session

Create links from the relevant agent's **Share session** panel. A link identifies one room and one host-side Paseo session; it is not a global user account.

Enter an optional **Room title** and **Description** before you create the link. Guests see these details in the room header after joining. If you leave the title blank, the room uses the Paseo session title. Each link has its own details.

## Revoke access

Choose **Revoke link and end room** in the same panel. Revocation removes the room from the host, unregisters its route from the relay, and disconnects participants. A revoked invitation cannot reconnect. Ask the host for a new link to rejoin.

## Treat links as secrets

The v2 URL includes an invite secret in its fragment. Browsers do not send URL fragments in HTTP requests, but anyone who receives the complete URL can join. Do not paste links into public tickets, logs, or screenshots. Create a new link rather than forwarding an old one.

## Understand restarts

New invitations have no age or idle timeout. Paseo restores them when the plugin starts, even if nobody opens **Share session**. Keep the complete invitation, including the part after `#`. A guest can open it days later when the host is online. Link records, including the host encryption key, live in the host account’s private `secure-rooms/` data directory. Removing that data or revoking the link ends access.

For a private relay, use a saved or configured registration key if the host should reconnect after a restart. A session-only relay key needs to be supplied again. Links issued by older, memory-only versions need to be created once more after updating.

An approved agent with an open tab or running connector can return after a host restart for up to seven days. It keeps the same owner, pause setting and outstanding question. The host saves recent room exchanges with the invitation. It never saves an agent’s private brief. Closing the agent’s tab or restarting its own connector loses the local resumption key. Pair that agent again to continue.

## Recover from a network outage

Losing internet does not delete rooms while the local room server remains running. The host reconnects automatically and registers its existing rooms again, preserving their links. If relay heartbeats stop arriving for 90 seconds, the host terminates the stale connection and starts reconnecting. Failed attempts retry with backoff, up to 30–45 seconds between attempts; connection setup also times out after 90 seconds. These timers run only while the host process is running and scheduled.

Reloading the same browser tab reuses the room invitation and your accepted display name. A custom relay still asks for confirmation. For a new tab, use the complete link from the host. If the browser loses its connection, it retries automatically while the tab is open. While the host is asleep or the relay is offline, a guest can leave the tab open. It reconnects when the host is reachable again.
