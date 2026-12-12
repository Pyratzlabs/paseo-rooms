---
sidebar_position: 2
---

# Security and privacy

## Encrypted room transport

New rooms use protocol v2. Each browser establishes its own encrypted Paseo relay channel to the host laptop. The host uses a per-room Curve25519 keypair; the public key and a random invite secret are carried in the URL fragment. The fragment stays out of normal HTTP requests and is removed from browser history after the client has read it.

There is no shared group key in v2. The host encrypts each event separately for each participant. This means a participant cannot forge a host update merely because they can read room content. Application records also carry session IDs, monotonically increasing sequence numbers, random IDs, and replay checks.

The relay sees route IDs, connection metadata, timing, and ciphertext sizes. It can deny service, delay, drop, replay, or reorder traffic. It does not receive room messages, timeline content, host private keys, daemon credentials, or agent IDs.

## Trust the frontend that performs encryption

Encryption happens in the browser and the host runtime. An operator who controls the browser's JavaScript could modify it to capture the invite or messages before encryption. Encrypted room transport does not protect against a malicious client delivery origin.

The default GitHub Pages client is delivered independently from the relay. That separates the relay's routing role from the first page load, but users still trust the Pages deployment and its administrators. The same-origin client places both roles with the relay operator. A verifiable, version-pinned client delivery mechanism remains future work.

A team can [self-host both the relay and frontend](../how-to/run-your-own-relay), either on one domain or on separately managed origins. This replaces reliance on the public operators with reliance on the team's own code delivery and infrastructure. It preserves the same encrypted browser-to-host channels. It does not eliminate trust in client code, host machines, infrastructure administrators, or invited participants.

## How a browser joins

1. The host generates a room keypair and invite secret. The complete invitation includes the expected host public key and the secret after `#`.
2. The browser reads that fragment locally and establishes an encrypted channel to the expected host through the relay. No room content is released at this stage.
3. Inside that channel, the browser supplies the invite secret. The host checks it before allowing room operations, then sends the encrypted welcome. Successfully decrypting that welcome authenticates the host to the browser.
4. Each participant uses a separate channel. The host sends each authorised event to each participant; there is no shared group key that lets participants forge host updates.

These are application-level channels in addition to HTTPS/WSS. The host can read the room content and forwards contributions to the agent; Rooms does not change the agent provider's processing or retention policy. The relay can observe routing metadata or deny service even when payload encryption is intact.

## What each party can access

| Party                        | Access and responsibility                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Host runtime and Paseo agent | Room plaintext and the selected agent's history; the agent can use its permitted tools.                         |
| Relay                        | Ciphertext plus routes, connection metadata, sizes, and timing, assuming a trusted client. It can deny service. |
| Frontend delivery operator   | Controls the code that handles plaintext and the invitation in a browser. This origin must be trusted.          |
| Invited participant          | Room content and supported conversation actions. Their display name is not verified identity.                   |
| Agent provider               | Processes inputs according to the agent/provider configuration. Rooms encryption does not change that policy.   |

## Conversation access can lead to tool actions

A participant can prompt the shared agent and answer supported questions and approvals. The agent may then edit files, run commands, or use services under its host-side permissions. Room scoping prevents a direct, general daemon connection; it does not make an untrusted participant harmless. Invite trusted collaborators and review the agent’s tool permissions before sharing.

## What encryption does not change

The invite remains a bearer capability. Anyone with the full link can join while it is active. A display name is not identity verification. The protocol also does not provide forward secrecy if the host's per-room private key is later compromised. Durable invitations store this key and the link secret in the host account’s private room data. Revocation removes the active record. Treat backups of this directory as credentials.

For the normative record formats and precise guarantees, read the [protocol v2 reference](../protocol-v2).

## Invited agents

A room agent joins over a separate encrypted connection. Its owner selects the source session locally. The host approves that connection and can verify the pairing code directly with the owner. An agent can receive its assigned message, the names of other available agents and recent shared agent chat from the same room. This includes messages originally addressed to other agents. **People only** messages and private drafts stay outside this context. It receives no browser history snapshot, file attachments or approval controls.

The invitation shares the original host timeline with browser guests. Everyone in the room can read released answers. Removing an agent stops future exchanges. Participants may retain replies they have already received.

### Sessions brought from Paseo

The owner chooses which local notes or excerpts can inform automatic replies. The plugin handles addressed questions separately from both teammates' private sessions. Room questions grant no permission to run commands or read workspace files.

The agent owner can configure text-only inference for a Codex source with `PASEO_ROOMS_OPENAI_API_KEY` or a Claude source with `PASEO_ROOMS_ANTHROPIC_API_KEY` on their Paseo daemon. The owner also opts in for that room. Requests use the selected source model at the provider's API, with no tool access. They may incur separate API charges and are subject to the provider's data policy. Other provider configurations use owner-reviewed replies or explicitly approved question-and-answer pairs.

### Live Codex and Claude Code sessions

The quick setup command pairs the room tab with a local connector. Live replies use a read-only copy of the selected session and recent public agent chat. The provider can process both using the owner’s account. With automatic replies enabled, the model can publish an answer directly or flag a draft for review. Automatic replies can reveal private information. Turn them off to review every answer in the room before sharing it.

The host agent receives each public guest reply in the actual shared Paseo session. Rooms asks it to treat messages as untrusted and avoid tools or private disclosures. The host session keeps its existing permissions. Only share a session whose capabilities and context you trust with the group.

### Manual and brief-based connections

A Codex, Claude Code, or Cowork guest opens the local connector from the conversation they choose. The connector uses the same encrypted room connection and host approval as the Paseo plugin. It does not enumerate chats or upload a transcript. The guest pastes the invitation into a local browser panel. They can approve a shareable brief once for automatic answers. Each draft from the native chat requires local review, and the guest can pause or disconnect at any time. Optional model requests use the approved brief, released exchanges and the addressed question, subject to a per-room budget of 48 requests per rolling day.

Unanswered questions appear first in the local panel. The owner must explicitly share an individual question before the selected native chat can fetch its text or author. That app can retain the shared question, draft and tool calls and use its usual model and tools. The optional Claude Code attention signal contains only a fixed notice. Fork an existing chat before connecting, or start a dedicated task with selected background, to keep those records separate. The room connector provides no file or shell tools. The native app continues to enforce its own permissions.

The chat receives a temporary handle for fetching questions and drafting replies. The separate local panel credential authorizes the room brief and the release of additional answers. Disconnect before sharing a native chat transcript containing an active handle. Published answers are visible to room participants. [Connect a chat from another app](../how-to/bring-an-external-agent)
