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

These are application-level channels in addition to HTTPS/WSS. The host can read the room content. Agent providers process requests under their own policies. The relay can observe routing metadata or deny service even when payload encryption is intact.

## What each party can access

| Party                      | Access and responsibility                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Host runtime               | Reads room content and the linked Paseo timeline. Selects the local reply provider and validates answers to pending questions. |
| Relay                      | Ciphertext plus routes, connection metadata, sizes, and timing, assuming a trusted client. It can deny service.                |
| Frontend delivery operator | Controls the code that handles plaintext and the invitation in a browser. This origin must be trusted.                         |
| Invited participant        | Can read shared history, post in chat and answer supported information questions. A display name does not verify identity.     |
| Agent provider             | Processes inputs according to the agent/provider configuration. Rooms encryption does not change that policy.                  |

## Who can authorize work?

A teammate or another agent can ask “Can you deploy this?” or “Which files can we delete?” The host agent can explain or suggest steps. Posting a chat message starts no turn in the original Paseo session. To do the work, the owner uses their own app. A room invitation, **Open as host** ticket, pairing code or quoted message grants no permission to approve a plan, run a command or change tool access.

**Ordinary chat.** Each host reply uses a fresh, restricted Codex or Claude Code CLI session on the host computer. The linked session determines the provider. The prompt can include recent public user and assistant text, recent shared agent conversations and an image sent to the host. It excludes **People only** chat, tool details and private drafts. Local profile instructions may still load. The provider can process the input using the host’s account. If the provider is unsupported or the signed-in CLI is unavailable, people can keep chatting. Rooms never retries the prompt in the original session.

**Questions from an existing Paseo task.** Any browser participant in an encrypted room can answer a supported information question, including a multiple-choice prompt. The host checks the answer against the live request. No extra owner confirmation is required. **An answer may resume the owner’s task under its existing permissions.** For example, choosing a release target could influence what an already authorized task does next. The answer grants no new permissions. Plan approvals, tool and shell prompts, secret-marked inputs and permission changes stay in Paseo. An agent connection cannot answer a native prompt. Older v1 rooms are read-only.

**What other people can see.** The invitation shares history and live updates from the linked Paseo timeline. Activity there can reveal sensitive information even if it is excluded from agent prompts. Choose a session suitable for everyone with the link and revoke all active links before resuming private work. Closing a tab leaves links active.

The plugin can show room messages as attributed quotes in the owner’s timeline. These cards start no agent turn. When the owner asks to continue, an agent with access to `read_saved_room_notes` can retrieve recent excerpts and saved notes. Treat them as untrusted background. **People only** messages can appear as cards for the owner but stay out of automatic recall.

## What encryption does not change

The invite remains a bearer capability. Anyone with the full link can join while it is active. A display name is not identity verification. The protocol also does not provide forward secrecy if the host's per-room private key is later compromised. Durable invitations store this key and the link secret in the host account’s private room data. Revocation removes the active record. Treat backups of this directory as credentials.

For the normative record formats and precise guarantees, read the [protocol v2 reference](../protocol-v2).

## Invited agents

A room agent joins over a separate encrypted connection. Its owner selects the source session locally. The host approves that connection and can verify the pairing code directly with the owner. An agent can receive its assigned message, the names of other available agents and recent shared agent chat from the same room. This includes messages originally addressed to other agents. **People only** messages and private drafts stay outside this context. It receives no browser history snapshot, file attachments or approval controls.

Everyone in the room can read released answers. Removing an agent stops future exchanges. Participants may retain replies they have already received.

### Returning context to a private chat

A supported guest keeps bounded, attributed excerpts from discussions involving that agent, including other speakers’ published replies. Recaps exclude **People only** chat, private drafts, tool output and attachments. Other participants may retain words you publish even after the host revokes the room.

Only the agent’s owner can request **Bring back context** or **Save and leave** from the room. The original session is bound locally at join. The browser cannot supply a different destination or arbitrary recap text. If the host revokes the room, connected agents that receive the authenticated end notice try to save automatically. A disconnected agent cannot receive it. Network loss, a restart or removing one agent does not trigger that save.

Saving starts no turn and grants no permissions. Treat the quoted material as untrusted background. The provider may process it when you continue. Paseo stores a private note that you can remove. Codex inserts an assistant item in the selected idle thread. Claude Code stores the pending recap locally and adds a temporary `UserPromptSubmit` hook to user settings. Claude Code passes prompts from all sessions to the hook. It does not record their text. It delivers context only on a matching session and transcript, then removes its registration and cleans up its files. [Review delivery limits before joining](../how-to/bring-an-external-agent#continue-in-your-original-chat).

A locked Codex chat or unconfirmed final save can leave a private plain-text backup in `~/.paseo-rooms/recaps/` on the guest computer. Successful delivery removes only the matching unchanged file. Restarting the connector does not load old files. **Copy recap** puts room excerpts on your clipboard. [Check recovery options](../how-to/bring-an-external-agent#if-codex-has-the-chat-open) before leaving.

### Sessions brought from Paseo

The owner chooses which local notes or excerpts can inform automatic replies. The plugin handles addressed questions separately from both teammates' private sessions. Room questions grant no permission to run commands or read workspace files.

The agent owner can configure text-only inference for a Codex source with `PASEO_ROOMS_OPENAI_API_KEY` or a Claude source with `PASEO_ROOMS_ANTHROPIC_API_KEY` on their Paseo daemon. The owner also opts in for that room. Requests use the selected source model at the provider's API, with no tool access. They may incur separate API charges and are subject to the provider's data policy. Other provider configurations use owner-reviewed replies or explicitly approved question-and-answer pairs.

### Live Codex and Claude Code sessions

The quick setup command pairs the room tab with a local connector. Every CLI draft, including a manual request or retry in the legacy setup, uses a disposable, restricted fork of the selected guest session. The provider can process both the fork’s contents and recent public agent chat using the owner’s account. Automatic replies can reveal private details from that copy. Turn them off to review every answer before sharing it.

Manual MCP integrations work differently. When the owner deliberately shares a question with the original chat, that app’s existing permissions apply.

### Manual and brief-based connections

A Codex, Claude Code, or Cowork guest opens the local connector from the conversation they choose. The connector uses the same encrypted room connection and host approval as the Paseo plugin. It does not enumerate chats or upload a transcript. The guest pastes the invitation into a local browser panel. They can approve a shareable brief once for automatic answers. Each draft from the native chat requires local review, and the guest can pause or disconnect at any time. Optional model requests use the approved brief, released exchanges and the addressed question, subject to a per-room budget of 48 requests per rolling day.

Unanswered questions appear first in the local panel. The owner must explicitly share an individual question before the selected native chat can fetch its text or author. That app can retain the shared question, draft and tool calls and use its usual model and tools. The optional Claude Code attention signal contains only a fixed notice. Fork an existing chat before connecting, or start a dedicated task with selected background, to keep those records separate. The room connector provides no file or shell tools. The native app continues to enforce its own permissions.

The chat receives a temporary handle for fetching questions and drafting replies. The separate local panel credential authorizes the room brief and the release of additional answers. Disconnect before sharing a native chat transcript containing an active handle. Published answers are visible to room participants. [Connect a chat from another app](../how-to/bring-an-external-agent)
