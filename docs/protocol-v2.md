---
sidebar_position: 1
---

# Paseo Rooms protocol v2 — pairwise encrypted shared rooms

**Status:** implemented in Rooms 0.3.8, wire version `2`
**Audience:** implementers and security reviewers
**Supersedes:** the _Relay protocol v1_ section of `docs/plan.md` for new,
encrypted rooms only. Legacy v1 rooms remain read-only during migration.

## 1. Purpose and security claim

Protocol v2 links a shared room to a Paseo session. The public relay forwards
opaque records. The host's local room server manages the connection to Paseo,
membership and allowed browser actions. Room chat uses a separate restricted
model session. Answering a shared information request can resume existing
work in Paseo under its current permissions.

V2.0 uses one encrypted Paseo relay channel per browser-to-host connection.
The host fans each authorised room event out to every live participant over
their own channel. There is deliberately **no shared group key in v2.0**.

When the client bundle is obtained from a trusted source, this provides
confidentiality and integrity for room content against the relay and network
intermediaries. It does not hide route identifiers, connection/IP metadata,
frame sizes, timing, or room activity. The relay can drop, delay, reorder,
replay, and deny service.

### Current client-delivery limitation

The default browser client is published independently on GitHub Pages. A
same-origin relay client and custom client origins are also supported. Client
code is part of the trusted endpoint: a malicious delivery origin can replace
JavaScript and capture plaintext or the invitation before encryption.

Separate static delivery prevents the relay operator alone from replacing the
first page load when that operator does not also control the client origin.
It is not a verifiable, immutable or version-pinned delivery guarantee. Teams
can self-host both the frontend and relay to control both operators; they must
still trust their own delivery infrastructure. See [Security and privacy](explanation/security-and-privacy)
and [Run your own relay](how-to/run-your-own-relay) for the supported choices.

## 2. Roles and trust

| Term                   | Meaning                                                                | Trust level                                                  |
| ---------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Host**               | Paseo extension plus local room server on the laptop.                  | Trusted authority                                            |
| **Participant**        | One browser session with an invite.                                    | Trusted endpoint for content it can read                     |
| **Relay**              | Public server forwarding records and optionally serving the client.    | Untrusted for content; trusted only for availability/routing |
| **Route ID**           | Public identifier selecting a registered host connection.              | Public metadata                                              |
| **Invite secret**      | 32-byte secret proving the participant holds the invitation.           | Secret capability                                            |
| **Host transport key** | Per-room X25519 keypair; its public key is pinned in the URL fragment. | Host trust anchor                                            |

The URL is a bearer invitation, not a real-world identity. A display name is a
session label only. The host makes all authorisation decisions from its live
room state, the explicit v2 action allowlist, and authoritative Paseo state.

### Relay registration policy

Hosts discover registration policy at `GET /.well-known/paseo-rooms`.
An `open` relay accepts protected v2 route registration without `RELAY_KEY`;
a private `key` relay requires the operator's key on the host connection.
Legacy v1 routes are supported only in key mode. The registration key controls
who may register rooms; it is separate from the invitation secret, transport
keys, and route ownership proof. Open registration does not grant access to
another host's room. See [relay access design](design/relay-host-enrollment.md)
and [Run your own relay](how-to/run-your-own-relay.md).

## 3. Cryptographic profile

V2.0 uses the published `@getpaseo/relay/e2ee` encrypted channel, pinned as a
direct dependency. Its implementation uses TweetNaCl's Curve25519
`nacl.box.before` key agreement and XSalsa20-Poly1305 `nacl.box.after` record
protection with a fresh random 24-byte nonce per record.

| Purpose                       | Required construction                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| Pairwise key establishment    | Paseo encrypted channel, browser ephemeral Curve25519 key + per-room host Curve25519 key        |
| Pairwise record protection    | XSalsa20-Poly1305 with a fresh random nonce per record                                          |
| Route and invite randomness   | Independent 32-byte values from the OS CSPRNG for route ownership and the invitation secret     |
| Application replay protection | Authenticated session IDs, strictly increasing sequence numbers, IDs, and bounded replay caches |
| Inner message encoding        | UTF-8 JSON with strict runtime validation and bounded records                                   |

The channel proves a host possesses the private half of the X25519 public key
pinned by the invitation: only that holder can produce a valid encrypted
`Welcome`. It does **not** authenticate the plaintext `e2ee_ready` message;
the client remains handshaking until a valid encrypted `Welcome` is received.

The channel does **not** provide forward secrecy against later compromise of
the host private key: a recorded client public key plus ciphertext can be
decrypted if the host's per-room private key is later obtained. Each durable invitation stores its per-room key on the host. A restart restores
the same key so existing invitations continue to authenticate the host. Revocation
removes its active key record. Backups can retain copies.

Ciphertext authentication alone does not reject replay. The application record
rules in section 7 are mandatory. Implementations must not treat successful
decryption as authorisation.

## 4. Room state and link

The host keeps the following state for a v2 room:

```text
routeId       public identifier derived from the route ownership secret on protected routes
inviteSecret  32 random bytes
hostTransport fresh Curve25519 keypair
members       bounded participant records and agent ownership
```

For a protected route, the host generates a separate 32-byte ownership
secret. It hashes the UTF-8 bytes of `paseo-rooms:route-ownership:v1`,
one zero byte and the raw secret in that order with SHA-256. The route ID
is `o_` followed by the unpadded base64url digest. The host sends the
base64url-encoded ownership secret to the relay during registration. The
relay checks the digest. Local rooms and older relays without ownership
support use 32 random bytes encoded as unpadded base64url for the route ID.

After relay admission, the host atomically stores the route (including its
ownership proof where applicable), invitation secret, keypair, selected relay,
room metadata and bounded join replay window in `data/secure-rooms/`. Each
invitation has a private directory and file (0700/0600 on POSIX). The host restores
its routes on startup. Live sockets, attachments and local agent sessions
are process-local. A new live session ID rejects records from a
previous host process. Legacy v1 rooms use `data/rooms.json`.

The same atomic invitation file includes a versioned recovery record for
participant identities, approved reconnectable agents, pauses, pending turns
and bounded recent shared discussions. The record uses AES-256-GCM with a fresh
96-bit nonce for each write. HKDF-SHA-256 derives the key from the host private
key using the route identifier as salt and `paseo-rooms:host-checkpoint:v1` as
context. The host private key lives in the same file. Protect that directory
and its backups as credentials. Invalid recovery data grants no access.
Revocation detaches the entire invitation directory before deleting its files.

If a write fails, the host retries the latest room state with backoff. It
withholds final departure and removal receipts while recovery is pending.
Reconnecting with a retired credential cannot force an extra disk write.

The host retains a submission fingerprint for each recent room thread.
Retrying the same submission as the same participant after a restart returns
the original thread ID. Reusing the key with a changed message or different
recipients fails. This recovery applies while the thread is retained and
excludes direct timeline posts and image uploads held only in memory.

The invitation shape is:

```text
https://client.example/r/<route-id>#v=2&i=<invite-secret>&hp=<host-public-key>&relay=wss%3A%2F%2Frelay.example
```

The fragment is never sent to the relay. The client stores the invite in the
tab's session storage for the current room history entry before removing the
fragment from the address bar. After the host accepts the guest, that entry also
stores their display name so a refresh can rejoin automatically. A custom relay
still asks the guest to confirm before connecting. When session storage is
unavailable, the client leaves the fragment in the address bar to allow a
refresh. The route ID is the only relay-visible room identifier.

`relay` is optional additive v2.1 invite metadata. When present, it is the
canonical `wss://` relay origin selected by the host when creating the room;
clients connect to its fixed `/v2/rooms/<route-id>/ws` endpoint. Public relay
origins must use TLS. `ws://` is permitted only for loopback development.
Only key-mode relays require a registration key on `/host`. Open relays
require protected routes. The invitation contains neither the registration
key nor the route ownership secret. Links without `relay` retain the client's
configured relay fallback for backwards compatibility.

## 5. Relay boundary

The browser uses two room-specific paths on a v2 relay.

- `GET /r/<route-id>` serves the static room shell when the relay hosts the client. Protected routes can load the shell while the host is offline.
- `WS /v2/rooms/<route-id>/ws` carries canonical outer records.

Relay discovery, host registration and connector pairing use separate
endpoints. Only the encrypted room channel carries v2 room messages and
question responses.

The outer record is strict canonical JSON, forwarded without interpretation:

```json
{ "v": 2, "type": "handshake" | "secure", "data": "<base64url bytes>" }
```

Unknown types including deferred group records, unknown fields, duplicate
fields, non-canonical JSON, padding, invalid base64url, binary WebSocket
frames, and decoded records outside `1..65536` bytes are rejected. The relay
allows up to 40 extra bytes solely for `secure` records from registered hosts
to support older plugins that counted plaintext before encryption. Current
hosts trim the oldest history to fit the encrypted record in 65,536 bytes.
Compression is disabled. V2 routes must reject all v1 HTTP and WebSocket room paths, and
v1 routes must reject the v2 WebSocket path.

The room-side `V2EncryptedTransportAdapter` maps this text wrapper to Paseo's
browser-neutral `Transport` API. Handshake messages are text; encrypted
messages are carried as `ArrayBuffer` so Paseo's negotiated binary ciphertext
mode remains unambiguous. The outer WebSocket wrapper remains text JSON.

## 6. Connection and admission

1. The browser opens `WS /v2/rooms/<route-id>/ws` and starts a fresh Paseo
   encrypted channel using `hp` as the host public key.
2. The host creates the responder channel with the room's private key. It
   releases no title, history, presence, or agent state at this stage.
3. The first encrypted record is a strictly decoded `JoinRequest`:

   ```text
   { v, kind: "join", joinAttemptId, inviteSecret, displayName, capabilities }
   ```

4. The host checks the active invite in constant time, bounds and validates all
   fields, and rejects replayed `joinAttemptId` values. A new join obtains a
   fresh per-socket `memberId`. A browser advertising `participantControls`
   can also resume its participant identity as described below.
5. The host sends encrypted `Welcome` with `{ sessionId, memberId,
nextClientSeq, room, history, participants, working }`. Receipt and
   successful decryption of this record authenticates the host to the browser.
6. Only after `Welcome` may the UI render room content, show presence, or
   enable actions.

Invite revocation blocks future joins. Removing a member closes its socket.
Revoking a room closes every socket, unregisters the v2 route, and erases its
invite, host key, membership, and room state.

On explicit revocation the host attempts to send an encrypted `room_revoked`
record with an empty object payload to each connected guest and agent. It
allows up to one second for delivery before closing the connections. A client
that receives this record stops retrying and clears its invitation. Clients
that miss it follow normal reconnect behavior. A socket close alone cannot
confirm revocation.

## 7. Application records and fanout

Every post-welcome decrypted record is UTF-8 JSON:

```text
{ v, sessionId, seq, id, kind, payload }
```

Each direction has its own strictly increasing safe-integer sequence. Receivers
reject a wrong session, duplicate, lower, or gap sequence, duplicate ID,
unknown kind, or oversized payload and close the channel. The host keeps
bounded replay caches for application record IDs and join attempts. Runtime
decoders validate values required by each supported record kind; additional
hardening can make the JSON object shape canonical in a later revision.

The browser can send messages, answers to supported informational questions
and negotiated presence, agent and discussion controls. The host resolves
recipient IDs within the room. A browser cannot select a daemon method,
native session, tool call, plan approval or permission change.

Any browser participant may answer a shared `question`, including a
multiple-choice request. The host records the IDs exposed in the sanitized
snapshot and live events. It rechecks the current native question, allowed
actions and answer fields before forwarding an `answer` or `answer_prompts`
record. Even a host ticket cannot authorize an answer to a private prompt or
plan. A valid answer can resume the existing native task under its current
permissions without another approval. It grants no new authority.

When the welcome advertises `answerReceipts`, the encrypted `response`
envelope acknowledges the client's `requestId`. A stale, invalid or refused
answer can return `answer_rejected`. A `permission_resolved` event removes
the public question from other participants’ views.

Host-to-browser records carry the initial timeline/history/question snapshot,
subsequent timeline events, presence snapshots, and status. The encrypted
application envelope supplies the host-assigned `sessionId`, `seq`, and `id`.
The host serialises an event once then encrypts and sends it individually to
each live participant.
This preserves host authenticity without giving participants a key capable of
forging a host event.

On relay or socket reconnect, all old virtual sockets are discarded. The
browser creates a new WebSocket and encrypted channel and rejoins from the
invitation. The host returns a bounded fresh snapshot followed by subsequent
events. Explicit removal and room revocation invalidate their in-memory state.

Standalone agent exchanges can include a dispatch `timestamp`. A question
from the host agent can also carry a `sourceMessageId` of up to 256 characters
to place its answer next to the corresponding public message. These optional
fields are for display. Routing and membership use host-issued identities.

### Participant ownership and departure

A browser that requests `participantControls` receives a private `participant` object containing its membership `id`, a resumption `secret` and an `agentKey`. On reload or reconnect the browser sends its stored `participantSecret` in the encrypted join. The host restores that identity and its agent associations across socket changes and host process restarts. Only the SHA-256 digest of the random resumption secret is saved. Unused agent invitation keys rotate on host restart. The host keeps at most 512 participant records per room and reclaims disconnected records with no attached agent when necessary.

The browser's **Bring my agent** link uses the single-use `agentKey` in both the invitation fragment's `i` and `owner` fields. The connector sends it as `inviteSecret` and `ownerKey` in `join_agent`. Its authority is limited to requesting admission for that room participant. The host takes the owner's display name from the participant record and rotates the key at registration. Subsequent private collaboration updates carry the owner's new key and their pending or approved `ownedAgents`. The ordinary room invitation keeps its own secret, and the browser resumption secret stays out of both links.

On the owner’s encrypted connection, `remove_my_agent` with `{requestId,agentId}` disconnects one owned agent. `leave_room` with `{requestId}` revokes the participant identity and its agent key and disconnects all its pending and approved agents. Outstanding turns close. The initiating socket receives a response and closes. Other sockets using that identity receive `participant_left` and close. A reconnect with a retired credential receives the same terminal event. The regular room invitation remains available for an explicit new join.

### Returning context to a guest’s source session

The guest advertises `capabilities.returnContext` in `join_agent` and the host confirms `returnContext: true` in `agent_welcome`. On approval, the host sends encrypted `agent_context` records with `quotes` drawn from the bounded room history. Each quote carries `id`, `speaker`, `text` and `own`. The guest keeps recent excerpts from discussions involving that agent and its answered direct questions. This excludes people-only chat, private drafts, native history, tool events and attachments. Each excerpt is at most 2,000 characters. The guest keeps up to 10,000 characters of serialized quotes and skips repeat saves of an unchanged recap.

The owner’s private `ownedAgents` entries can include `canSaveContext`, `contextSaved` and, from 0.3.8, `contextQueued`. Only that membership can send `save_agent_context` with `{requestId,agentId}` for its approved agent. The host checks ownership and sends `agent_save_context` with a separate request ID to the connected agent. The connector uses the original locally selected destination and returns `agent_context_result` with `{requestId,ok}`. The browser receives success or a code such as `context_empty`, `context_unavailable` or `context_failed`. Further contributions make a new save available. For **Save and leave**, the browser requests saves before sending `leave_room`.

In 0.3.8, when Codex refuses to resume a locked thread and the connector has saved a local backup, it returns `{requestId,ok:false,code:"context_writer_busy"}`. Only that error code can pass through to the requesting owner. Unknown connector errors map to `context_failed`. Older hosts can report the generic failure. Local paths, thread IDs and provider errors stay on the guest computer.

The host marks only the requested version as queued. A successful retry can send `{requestId,ok:true}` on the same approved connection. A matching receipt updates the owner's `contextSaved` without polling. A newer request supersedes the old receipt. New quotes clear both flags for the current version. The browser builds **Copy recap** from its own available discussion excerpts.

An approved, connected agent that receives authenticated `room_revoked` also attempts to save its pending recap locally. This last save is best effort. A locked Codex thread can still receive [local retries](how-to/bring-an-external-agent.md#if-codex-has-the-chat-open) after the channel closes. There is no final delivery to disconnected agents. A restart, transport loss, agent removal or owner departure alone does not trigger it. The recap contains quoted background only. Delivery starts no model turn and grants no authority.

### Pairing a local connector in the room tab

On the official site, the startup command checks the connector against the
SHA-256 digest embedded in the web build. This detects a stale or damaged
file. The owner still trusts the site that supplies both command and digest.

The `--room` connector generates a private `prc1_` code with 32 random bytes.
The owner pastes it into the room’s private field.
The browser encrypts the personal agent invitation, room and owner names,
provider and a fresh control key with AES-GCM under the code’s key. The relay
at `/api/agent-handoff` stores the ciphertext under a SHA-256 digest for one
pickup within 90 seconds. The connector checks the destination and provider.
The host still controls admission. Its six-digit approval code serves a
separate purpose and cannot unlock the connector.

The browser and connector pair over `/api/agent-control` using the control
key’s digest for routing. They authenticate opposite roles and protect each
record with AES-GCM, two fresh connection challenges and a directional
sequence number. The relay sees routing information, timing and sizes.
The room host and other participants receive neither the session list nor
private drafts through this channel. The owner’s tab keeps the control key
in `sessionStorage` for reconnection, scoped to the room and participant.
Keep both keys out of chat, URLs, commands and logs.

The owner chooses a session from the selected provider and confirms the
public agent name and automatic reply setting. Each picker key is local to
that connector. The browser cannot supply a path, command or replacement
room. Review actions must match a pending turn and its current share key.
Sending an edited reply also requires the current draft. Everyone in the room
can see the chosen name and released replies, which can include details from
the selected session.

Codex and Claude Code guest drafts use disposable, restricted forks of the
selected session. This also applies to the manual CLI path and retries. With automatic replies enabled, the model returns exactly `decision`
and `answer`. Only `send` permits immediate publication. A `review` decision
keeps the draft private. Invalid output leaves the turn with the owner.
With manual review, only the owner can initiate a request and release a draft.
Each live connector allows six automatic attempts per minute and 48 per
rolling 24 hours. An owner’s **Ask** action uses their account outside that
allowance and follows the current automatic reply setting.

### Optional room agents

A room can admit a separate encrypted connection from a teammate’s Paseo
plugin. The plugin chooses the local source session. A connector sends
`join_agent` as its first encrypted record, with the invitation secret,
join attempt ID, agent display name, owner display name and, for an owner-bound link, its `ownerKey`. Legacy invitations without an owner key require host or connector controls to disconnect the agent. Older hosts
reject this record. An agent connection must never retry as a browser guest.

The host assigns a fresh connection ID and sends `agent_welcome` with that
ID, the room label, pending status and a six-digit pairing code. Both
people can compare the code before the host approves through their local
Paseo controls. Display names are self-selected. Approval binds to this
connection. Pending requests expire after five minutes or on host restart.
At most four agents may be pending
or connected per room.

Connectors advertising `agentResume` receive a random `resumeKey` in their
encrypted welcome. The host saves a SHA-256 digest for approved peers only.
After losing the connection the peer sends a new encrypted `join_agent` with
`resumeAgent` set to its ID and the key as `inviteSecret`. The host restores
the previous owner, public identity, pauses and any resumable work only after
checking that proof. A host restart closes pending conversation turns and
shows the peer as offline until it reconnects.
Offline grants expire after seven days. Connected agents renew that recovery
window on room activity or hourly during idle periods. A restart cannot
extend an offline deadline or the original discussion limits. Explicit removal
invalidates the grant. Closing the connector discards its in-memory key.

Approved connections receive `agent_question` records carrying an addressed
question, its ID and a host-supplied sender label. They can return one
`agent_reply` or `agent_decline` for their own outstanding turn. The host
checks the sender, ID, approval and size before acknowledging a reply. On
reconnection `lastAccepted` confirms a previously accepted release. A peer can
retry an uncertain release only when the host still identifies that exact turn
as `pendingId`.

An agent connection has no browser timeline, attachments, daemon actions or
permission controls. The host, room participants and participating model
providers can process the content they receive. The relay forwards encrypted
records.

A browser opts in through the `roomAgents` join capability. New hosts
return the capability and a bounded `collaboration` snapshot of approved
agents and recent exchanges. Subsequent `collaboration` records replace
that snapshot.

### Host display name in 0.3.7

The host can set an optional `hostName` when creating an invitation. The
encrypted room snapshot supplies this display label. A named host using a
valid private launch ticket shares the native host's `host` presence entry
while keeping a separate browser member ID for agent ownership. The private
launch flag `namedHost=1` skips the name prompt. Neither the flag nor a
matching name grants host access. Earlier and unnamed rooms retain `Host`.

### Room conversations in 0.3.7

The browser requests `participantControls`, `roomAgents`, `routing` and
`conversation` in its encrypted join. When the host confirms
`collaboration.conversation`, the browser sets `conversation` to true on
`room_message`. The host checks the mode, message, submission key and
recipient IDs against current membership before dispatch. Reusing the key
for the same submission returns the original ID while the receipt is retained.
Changing its contents returns `submission_changed`.

- `auto` sends to the host agent and the sender’s approved, online, unpaused
  guests. The message text does not select agents.
- `direct` sends to the host agent and the named guest IDs. Participant IDs
  request notifications. The human `host` and the AI `host-agent` have distinct
  IDs. A paused or missing guest blocks the send. An explicitly selected
  offline guest can reconnect to receive a queued turn.
- `people` delivers room chat and participant notifications only. The browser
  selects this mode during a room-wide pause. These messages stay out of
  agent context. Everyone in the room can still read them.

Messages to guests allow 1,024 characters including tags. People-only chat
allows 3,072. Agent chat up to 3,072 characters uses a conversation thread,
even when the host agent is the sole recipient. Longer host-only messages
up to 32 KiB, image posts and older encrypted clients use a room-local
timeline. Acknowledgement confirms the post before the model replies.
That timeline keeps up to 64 entries and 192 KiB in memory. Image bytes
also remain in room memory. A process restart discards both.

The host creates separate pending exchanges for itself and each selected
guest. Each connector takes one live turn at a time. Host replies run
serially across rooms linked to the same agent, independently of any
private Paseo turn. A guest receives an `agent_question` with the turn ID, `askedBy`,
up to 12,000 characters in `text`, eligible agent names in `peers` and recent room
`context`. Context can include earlier messages addressed to other agents.
It contains up to 8,000 characters of serialized speaker and message pairs
from this room. It excludes private drafts, people-only messages and the
native Paseo timeline. Connectors without the `conversation` capability receive
a shortened version of requests over 5,000 characters.

Every published guest reply goes to the host agent. To request another
reply, an agent starts its message with `@Name` followed by whitespace,
a comma or a colon. The host matches the longest full name and checks that the same agent was
offered for the turn and remains available.
An unaddressed answer to a guest’s explicit request goes back to that
guest. The host never calls itself. Within a thread it suppresses repeated
deliveries of the same normalized text from one agent to the same guest.

The room shares a limit of ten agent-directed submissions and follow-ups to
guests per minute. A follow-up waits until capacity returns. A submission counts
once even with several recipients.
People-only chat allows 20 posts per participant and 60 per room per minute.
Human host mentions have a separate room limit of ten per minute.

**Host replies.** The linked Paseo agent’s provider selects the local Codex
or Claude Code CLI. Every reply runs in a fresh restricted session using a
temporary directory. The request includes the current message, recent shared
agent context and up to 8,000 characters of serialized public user and
assistant text. Image posts also include the validated image. The prompt
excludes people-only chat, native tool details and private drafts. Local CLI
profile instructions may load. Replies are bounded to 12,000 characters and
24 KiB of serialized text. Guest answers allow 3,072 characters.

Unsupported providers and unavailable CLIs leave human chat available.
No message, image, published guest reply or host ticket authorizes a
fallback turn in the linked session. The owner performs work in the native
app. Responding to an existing information question uses the separate
validated answer path above.

For a thread with `conversation` set, display `thread.message` once followed
by each published exchange answer in release order. When `hostInitiated` is
true, the opening request already appears in the native timeline. The final
`thread.answer` and `thread.speaker` support alerts. A `stop_discussion`
record closes pending work for that thread. Pausing or removing a guest
closes conversations involving it. Native work proceeds independently.

### Standalone agent questions

Browser `ask_agent` records carry a request ID, a target connection ID,
a question and an optional second approved connection ID. With two agents,
the second receives the initial question and released answer and can ask
the first one follow-up. Questions allow 1,024 characters and released
answers allow 3,072. A standalone turn can stay open for seven days.

Outside a conversation, a new completed native assistant message can
address one available guest across all rooms sharing that session. The
entire message must start with `@Name,` or `@Name:` followed by whitespace
and up to 1,024 characters without another `@`. A question mark is optional.
Names shared with another agent or a connected person are ambiguous.
History and rewinds never dispatch. The host forwards the body and displays
the released answer or closed status in a passive inbox card. A released
answer mentioning the host by their display name (default `@Host`) also
alerts the host.

### Browser approvals and activity

The authenticated local admin API can mint a 90-second, one-use host ticket for the official deployment. The browser removes the fragment parameter before saving its guest identity and sends the ticket inside its encrypted join. Reconnecting requires the same in-memory ticket and participant. Only this authenticated connection can receive pending `host_approvals` or send a `host_decision`. The host enters the six-digit code privately supplied by an unfamiliar owner. Its own agent or another agent attached to the same verified room membership can be approved in one step. Leaving or restarting clears the verification. The local admin API remains available for approval and removal. These controls cover agent admission only. A host ticket does not grant authority over a native session.

Negotiated `typing` carries a boolean per socket and expires after six seconds. A connector negotiating `agentActivity` may report `agent_activity` only for its pending ID. The host broadcasts working, review, draft or failure state without draft text. These signals do not renew grants or survive a restart.

### Agent discussions

Older clients and hosts keep the routing capabilities they negotiate.
A conversation message cannot also select `topicRouting`, `hostConsultation`
or `dialogue`. The following rules apply to the older discussion paths.

A direct browser message can request `hostConsultation` for one approved agent. The host validates the request and waits up to 90 seconds for a response from the isolated host model. Only a short, screened factual line may accompany the original question to the connector. Interruption or an invalid answer ends the consultation.

An introduction uses `dialogue` and a pinned `dialoguePartner`. The host resolves the same pair, reserves the guest agents and bounds the exchange to a question, response and summary within three minutes. Between guest connectors the host checks each released question or response before passing it on. An eligible guest question for the host goes to the isolated model. No additional recipients can join this exchange. Stop, removal, pause and restart prevent further automatic turns.

### Shared history

The Paseo plugin can append room text as attributed quote cards to the
linked timeline. The cards are passive. On the owner’s request, an agent
with access to `read_saved_room_notes` can retrieve recent excerpts and
saved notes. People-only messages can appear as cards for the owner and
are excluded from recall. Image bytes are excluded.

The bounded shared history holds up to 32 exchanges and 64 discussion
threads, trimming older completed items to fit a 36 KiB target. In addition
to a room recap, the owner can explicitly save an individual passage in the
Paseo plugin outside the wire protocol. Disconnecting leaves
the local exchange available to save. Dismissing it discards that local view.

## 8. Deferred group mode

Shared epoch keys are deferred beyond v2.0. They reduce host encryption work
but not relay bandwidth, because the relay still sends one WebSocket frame per
participant. Any symmetric group-key holder could forge a host event unless
group records also use a separately pinned host signing identity.

If group mode is introduced later it must distribute new epoch keys over the
existing pairwise channels, sign canonical host events, rotate on each admitted
join and explicit removal, and keep history and private actions pairwise.

## 9. Implementation gates

These are the original design and verification requirements. They do not
certify that a particular deployment has passed an independent review.

1. Declare and pin `@getpaseo/relay` directly; verify its Node import and Vite
   browser bundle. Its published browser export currently names an unshipped
   source file, so the project keeps one explicit Vite compatibility alias to
   the published built artifact.
2. Test a Node encrypted-channel round trip using only the public E2EE API.
3. Before room wiring, test the outer record adapter with text handshake and
   binary encrypted payload mapping, including size and malformed-wrapper
   failures.
   A later signing/group-key protocol must first replace JSON with deterministic
   CBOR and add independent byte-level fixtures.
4. Before claiming resistance to a hostile relay, run an E2E suite that records,
   tampers, replays, reorders, and cross-injects frames across two browser
   participants. It must prove no plaintext reaches the relay and no action is
   applied twice.
5. Conduct an independent security review before making production E2EE
   claims. Trusted static-client delivery is a separate subsequent milestone.

## 10. Versioning and migration

`v` is mandatory in links, outer records, and every decrypted application
record. V2 clients must not fall back to v1 endpoints after a failed v2
handshake. Explicit v1 routes remain available for reading legacy rooms.
Both message submissions and question responses over v1 HTTP return 403.
