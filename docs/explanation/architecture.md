---
sidebar_position: 1
---

# Architecture

Paseo Rooms links a shared discussion to an existing agent conversation. The host runtime reads the Paseo timeline and generates room replies separately.

<div className="rooms-diagram" role="region" aria-label="Room architecture diagram; scroll horizontally on small screens" tabIndex={0}>
  <img src="/docs/img/diagrams/room-architecture.svg" alt="Browser participants use a trusted static client and encrypted channels through a public relay. The host plugin runtime connects outward to that relay and uses the local SDK to reach the Paseo daemon and shared agent." />
</div>

<p className="rooms-diagram-hint">Scroll sideways to explore the diagram, or open it full-size below.</p>

[Open the full diagram](/img/diagrams/room-architecture.svg).

## The plugin brings sharing to the session

The **Share session** panel belongs to Paseo's plugin system. Its daemon-side code starts the local room runtime on first use and creates or revokes rooms for the selected agent. The runtime holds the local admin token, agent mapping, invite state, and room keys. The daemon owns the agent timeline; Rooms reads history and subscribes to live events through the official `@getpaseo/client` SDK.

Invitations and bounded recent discussion state survive a host restart. The runtime reconnects to the relay and registers saved routes. Open sockets, direct room timeline posts and uploaded images live in memory. Restarting the process loses that temporary data.

The plugin appends published room text to the linked Paseo timeline as attributed quote cards. These cards start no native turn. On a later owner request, a supported agent can use `read_saved_room_notes` to recall recent excerpts and saved notes. Recall excludes **People only** chat.

## The relay connects browsers to the host

The laptop establishes an outbound WebSocket connection. There is no need to expose the Paseo daemon or a laptop port to the public internet. A public relay maps an opaque room route to that host connection and forwards records. Hosts register their routes again after a relay restart or network outage.

Each participant has its own encrypted channel to the host. The relay sees routing metadata and traffic sizes, but not the room payloads under the trusted-client assumptions described in [Security and privacy](security-and-privacy). It does not hold a conversation database or daemon credentials.

## How agent replies and questions work

A message directed to agents or a published guest reply reaches a fresh, restricted Codex or Claude Code CLI session on the host. The linked Paseo session selects the provider. Rooms supplies recent public messages from people and agents. It excludes tools’ inputs and outputs, private drafts and **People only** messages. A CLI may still load local profile instructions. If the CLI or provider is unavailable, human chat remains available. The runtime never sends the message to the owner’s working session as a fallback.

A separate path lets collaborators answer supported informational questions from the linked Paseo session, including multiple-choice questions. The host validates the answer against the pending request and forwards it without a second approval. This can resume work under the session’s existing permissions. Plans, tool approvals, permission changes and private prompts stay in Paseo. Host tickets allow room administration only.

Rooms removes prompt and answer details from recognized question and plan tools in the browser timeline. Other ordinary messages remain visible. Reconnecting guests receive the current supported questions alongside shared history. The [security guide](security-and-privacy) explains what the owner should check before sharing.

## Browser delivery and relay routing are separate

By default, room links open the independently published GitHub Pages client. The configured product site, documentation, and default relay use `paseo-rooms.pyratz.com`. The **Pyratz Labs** client preset serves the room UI from the relay origin instead. A custom client and a custom relay can also be selected independently.

The invite fragment carries the relay chosen for the room, so changing a default does not rewrite an existing link. A client asks for confirmation before connecting to a relay other than its configured default. A static host needs an SPA fallback for `/r/<route-id>`.

Separating the client origin from the relay separates their delivery responsibilities; it is not a substitute for trusting the code served by the client origin.

## Images follow the same room boundary

A participant’s image travels over encrypted room records to the host. The host validates the image, keeps it in bounded memory for this room and passes it to the isolated host model for that reply. The original Paseo agent and guest agents receive no image. Participants can fetch it over their encrypted channels. No public image URL or arbitrary file download endpoint exists.

Image posts and host-only messages over 3,072 characters use a temporary room timeline. Shorter host-only messages use normal discussion threads, including when no guest agent is connected. Images uploaded directly through Paseo’s composer stay outside Rooms. The [first-room tutorial](../tutorials/share-your-first-room#send-an-image) covers formats, limits, delivery and retention.
