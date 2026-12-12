# Shared room web UI

## Room chat

The room link grants access to the shared conversation. Everyone who joins
can read the chat, including **People only** messages. Keep the link private.
The host manages access and approves guest agents. Collaborators can post,
connect an agent and answer supported information questions. The room shows
recent history and live updates from the linked Paseo session. Revoke the
invitation before resuming private work in that session.

The host replies to room chat through a fresh, restricted local Codex or
Claude Code CLI session, using the provider of the linked Paseo session.
Its prompt can include recent public user and assistant text, shared agent
conversations and an attached image. Tool details, private drafts and
**People only** messages stay out of that context. Profile instructions may
load. When the CLI or provider is unavailable, people can keep chatting.
There is no fallback to sending chat into the private session.

## Navigation

The optional **Your name** field comes before the room title and description in
**Share session**. A named host has one entry in **People** when using **Open
as host**. Use that name for their messages, mentions and notifications.
Existing and unnamed rooms keep **Host**. The AI stays **Host agent**.

The room header shows the room title and connection status. Open the title
for room details. The app switcher links to other Pyratz Intelligence apps.
The room sidebar groups **People** and **Agents** and offers **Bring my agent**,
**Catch up**, desktop alerts and **Leave room**. Select a person or agent to
insert a mention and focus the composer. Owners can pause, resume or remove
their own guest agents. Leaving removes the agents attached to that identity.

## Returning guest context

Keep the name, owner and status visible. Only the owner sees the **•••** button. Its menu lists **Bring back context** for supported, approved agents, then **Pause agent** or **Resume agent**. Separate **Remove from room** at the bottom.

**Bring back context** saves recent excerpts of that agent’s discussions
for the next prompt in the original chat without starting a turn. Show
**Context saved** only after the connector confirms the save. For Claude
Code, this means the connector queued the recap locally for the next prompt.
The owner may need to reopen the chat. A new contribution makes the button
available again.

In 0.3.8, **Saved locally** means the Codex chat was locked and the
connector kept a recovery copy. Keep the menu open on failure. When
excerpts are available, offer **Copy recap** there and in the leave dialog.
If clipboard access fails, select the text for manual copying. A delayed
receipt can update the owner’s status without a reload. New contributions
need a fresh save.

With unsaved context, **Leave room** offers **Save and leave**, **Leave
without saving** and **Cancel** on the room page. Show the status for each
agent. Save only to connected, supported agents. Show offline agents as
unavailable and keep **Leave without saving** available. A failed save
keeps the page open for **Retry and leave**. When the host chooses
**Revoke link and end room**, connected agents that receive the authenticated end notice
try to save automatically. A disconnected agent misses that save. Transport
loss and host restarts do not trigger it.

See [Continue in your original chat](how-to/bring-an-external-agent.md#continue-in-your-original-chat)
for Paseo, Codex and Claude Code support.

## Information hierarchy

1. **Conversation** — human messages and assistant output are primary.
2. **Work in progress** — a small persistent indicator when the agent is
   running; streaming text remains in the conversation.
3. **Work detail** — show compact activity for tool calls, todo updates and
   failures. Keep reasoning collapsed until the reader opens it.
4. **Room status** — connection/reconnection, send errors, rate limiting, and
   unavailable replies are clear without displacing the conversation.

## Timeline presentation

For a conversation thread, show the original message once and each published
agent reply beneath it in release order. Render public chat messages as Markdown,
including history. Keep the original text for copying. If two different agents
post the exact same reply consecutively in a thread, show the second speaker
and an expandable **Same reply as** label. Label the room AI
**Host agent**. The thread’s final answer supplies alerts and catch-up text.
Do not repeat it as a summary. Show pending activity and **Stop** while work
remains. Stopping closes the discussion. Independent native work is unaffected.

With quick setup, only the owner sees review controls and private drafts.
Automatic replies let Codex or Claude Code publish directly or request review.
After a failure or an automatic usage limit, **Ask** uses the owner’s current
setting and can publish immediately. With automation off, **Ask** produces
a private draft. The owner can edit and choose **Send to room** or decline.

The native Paseo timeline uses the following presentation.

| Paseo item/event                          | Room presentation                                                                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `user_message`                            | Right-aligned message card with a participant name. Preserve the existing `[Name]` convention, but never show the prefix as message body. |
| `assistant_message`                       | Left-aligned Markdown message card. Consecutive live pieces append to one open card.                                                      |
| `reasoning`                               | Keep **Thinking** collapsed by default. Show plain text when expanded.                                                                    |
| `tool_call`                               | Show the tool name and status in a compact activity row. Keep raw inputs and outputs out of the row.                                      |
| `todo`                                    | Show a compact checklist with completion marks.                                                                                           |
| `turn_started` / terminal turn events     | Show one working indicator and a concise notice if the turn fails or is canceled.                                                         |
| Supported native information question     | Show an inline card attributed to the host agent with the available choices or text fields.                                               |
| Plan, command, tool or permission request | Keep it in the owner’s native app. Omit the card and notification even on older snapshots.                                                |
| Unknown future item                       | Skip the item and continue rendering the rest of the timeline.                                                                            |

Markdown must be rendered from a safe, allowlisted subset. Raw HTML, script
URLs, and untrusted link schemes are never rendered. External links open in a
new tab with `noopener noreferrer`. Show Markdown image descriptions without
fetching remote images. Encrypted image attachments have their own viewer.

## Shared information questions

Ordinary chat questions use the composer. For a supported information
request from the linked Paseo session, show its question card to everyone
in the encrypted room. A teammate can answer a multiple-choice prompt or
provide the requested information without another owner confirmation.
Show the host agent's name and only the fields the host supplies. A question
may offer answer buttons or a set of prompts with single choice, multiple
choice or typed answers. Never turn Markdown bullets or ordinary chat text
into provider actions.

Disable a submitted card while awaiting the result. Reconcile stale cards
when someone else answers first. Restore currently supported pending
questions from the host snapshot on reconnect. Filter out stale plan
approvals and empty placeholders before rendering cards or raising alerts,
both on reconnect and during live updates.

### Authority boundary

A validated answer can resume the owner’s current work under its existing
permissions. The server checks the request and its permitted answers against
the live session. It rejects unauthorized actions and stale answers. Plan
approvals, shell and tool approvals, secret prompts and changes to permissions
stay in Paseo. **Open as host** authorizes room administration only.

The plugin displays room posts as attributed quotes in Paseo. A quote never
starts a turn. On request, supported providers can retrieve recent excerpts
with `read_saved_room_notes`. People-only messages stay out of this recall.

## Composer

Check the recipient preview before sending. With a host advertising
`collaboration.conversation`, delivery depends on the selected mode and
recipients. The sender can write in any language.

- **Auto** includes the host agent and the sender’s connected, unpaused agents.
- **Tagged** includes the host agent and only the tagged guest agents. Tagging
  a person requests a notification. Tag the human host by name. Choose
  **@Host agent** alone to address just the AI. Resolve ambiguous, missing
  or stale tags before sending. Busy agents queue turns. An explicitly tagged
  offline guest can receive its turn after reconnecting.
- **People only** keeps this message out of current and future agent context.
  Select it after tagging a person to notify them without asking an AI.
  A host pause also switches chat to people only.
- Messages to guests allow 1,024 characters including tags. People-only
  messages allow 3,072. Host-only messages use normal discussion threads
  up to 3,072 characters, even when there are no guest agents. Longer
  host-only text up to 32 KiB and images use the room’s in-memory timeline.
  Images go to the isolated host model and cannot accompany people or guest tags.

Older hosts retain their previous routing and discussion previews. The client
uses only the capabilities confirmed in the welcome. On desktop, press
`Enter` to send or `Shift+Enter` for a newline. Mobile uses the native
multiline keyboard. Wait for confirmation and show recoverable send errors
without duplicating messages in the timeline.

## Connection and synchronization contract

Encrypted rooms load history, presence, collaboration state and pending
questions from the host’s welcome. Live events update the timeline.
Each collaboration snapshot replaces the previous one. On disconnect,
the room keeps the current view and retries with backoff. A new welcome
restores the host’s current state. The original unencrypted client fetches
room details and history separately. Legacy v1 rooms are read-only.

## Responsive layout

- Below 840 px, the header menu opens a drawer containing the app switcher
  and room controls. Close it with the close button, Escape, a tap outside
  or a selection that returns to chat.
- From 840 through 1,359 px, the sidebar starts collapsed. At 1,360 px and
  wider it starts expanded. The arrow toggles it. **⌘B** or **Ctrl+B** works
  outside text fields and dialogs. The browser remembers an explicit choice
  when local storage is available.
- The composer stays at the bottom. The sidebar scrolls separately from chat.
  Reduced motion settings disable the sidebar and drawer animations.

## Original design notes

The remaining sections record the first-release design and delivery plan.
For the current interface, use the behavior described above.

## Visual language — Paseo-aligned

The room should feel recognizably at home beside Paseo without impersonating
the full desktop application. Adopt its quiet, information-dense visual grammar:
neutral surfaces, one restrained green accent, fine dividers, compact utility
text, and visual emphasis earned by content rather than decoration.

### Tokens

Use this as the initial CSS token set, derived from Paseo's default themes.
It is deliberately semantic so future tuning does not require repainting every
component.

| Token                | Light     | Dark      | Use                                  |
| -------------------- | --------- | --------- | ------------------------------------ |
| `--surface-0`        | `#ffffff` | `#181B1A` | page and primary conversation canvas |
| `--surface-1`        | `#fafafa` | `#1E2120` | subtle raised/hover surface          |
| `--surface-2`        | `#f4f4f5` | `#272A29` | input and quiet cards                |
| `--surface-sidebar`  | `#f4f4f5` | `#141716` | optional room-details rail only      |
| `--text`             | `#1a1a1e` | `#fafafa` | primary prose                        |
| `--text-muted`       | `#71717a` | `#A1A5A4` | metadata and inactive utility text   |
| `--text-extra-muted` | `#a1a1aa` | `#717574` | timestamps and de-emphasized detail  |
| `--border`           | `#e4e4e7` | `#252B2A` | dividers and input edges             |
| `--accent`           | `#20744A` | `#20744A` | selected/affirmative interaction     |
| `--accent-bright`    | `#239956` | `#7ccba0` | hover/focus and live emphasis        |
| `--danger`           | `#b04138` | `#c64f43` | destructive/failure state only       |

Use the system UI stack (`system-ui, -apple-system, BlinkMacSystemFont,
"Segoe UI", Roboto, Helvetica, Arial, sans-serif`) and a conventional
monospace stack for code. The base reading size is 15px; compact metadata is
12px; standard UI labels are 14px. The rhythm is a 4px grid: 4, 8, 12, 16, 24, 32. Border radii remain small: 4px controls, 6–8px cards, 12px only for large
grouped surfaces. Shadows are exceptional—use borders and surface steps first.

### Composition

- Keep the conversation on an uncluttered `surface-0` canvas with a readable
  max width. The screenshot's broad whitespace is intentional: it supports
  long-form agent output better than a chat-app bubble wall.
- Human messages can use a quiet `surface-2` rounded block; assistant content
  should normally sit directly on the canvas, with a card only where grouping
  or an interaction requires it.
- Tool activity, reasoning, and todos use a 1px left rule or a low-contrast
  `surface-1` row—not bright cards competing with conversation.
- Decision cards use the accent only for the selected/primary action. Their
  other actions are bordered neutral controls, matching Paseo's restrained
  control hierarchy.
- A tiny status dot and muted label communicate live/reconnecting state; avoid
  a large colored banner except for an actionable failure.
- Motion is short and functional: gentle disclosure expansion and a restrained
  live cursor/working indicator. No animated gradients, glass effects, or
  decorative chat bubbles.

The public room should default to the system light/dark preference. A later
preference may expose Paseo-compatible tint choices, but the first release
ships only the default Paseo green-tinted dark and neutral light themes.

## Implementation direction

Keep the public relay contract unchanged: collaborator traffic can only reach
`/r/<token>` and `/api/rooms/<token>/...`. The room must therefore remain
self-contained or ship an explicitly relay-routable static asset path; the
first implementation should preserve the current self-contained room document
to avoid widening the public surface while the UI is being stabilized.

Separate the frontend into testable layers even if it is bundled into one HTML
file:

1. API/socket transport and reconnect state.
2. Timeline normalization and reconciliation.
3. Rendering primitives (message, Markdown, activity, todo, status).
4. Page layout and composer interaction.

Adopt a component framework only if it materially improves this separation;
the framework must not force the relay to expose unrestricted asset routes.

## Explicit non-goals for the first release

- Participant authentication, profiles, presence, or typing indicators.
- Permission approval from the room.
- File browsing, terminal access, or workspace metadata.
- Full fidelity rendering of every provider-specific tool payload.
- Editing/deleting messages or room administration from the share URL.
- A complete copy of the Paseo desktop interface.

## Delivery slices and acceptance criteria

### Slice A — interaction foundation

- Introduce the normalized timeline model and reconnect/reconciliation logic.
- Preserve all current room behavior and security invariants.
- Add automated coverage for history + live ordering, streaming coalescence,
  reconnect re-sync, and error states.
- Add the server-side pending-question projection and scoped question-response
  endpoint, with tests proving that tool/plan/mode requests cannot be resolved
  from a room URL.

### Slice B — readable conversation

- Deliver polished responsive message cards, safe Markdown, working state,
  unread affordance, question decision cards, and the improved composer.
- Verify real room behavior at narrow phone and desktop viewports.

### Slice C — agent-work details

- Add collapsible reasoning, tool, todo, permission, and terminal-turn cards.
- Ensure a noisy tool-heavy session remains easy to scan.

### Slice D — refinement

- Empty/loading/invalid/revoked states, accessibility pass, motion restraint,
  and visual regression coverage.

## Decisions to make before Slice B

1. Visual character: **Paseo-aligned calm utilitarian** (recommended and
   specified above), or a distinct "shared room" identity?
2. Reasoning visibility: collapsed by default (recommended) or always visible?
3. Tool activity: names/status only (recommended) or selected details exposed
   to collaborators?
4. Should the host have a visibly distinct author treatment from collaborators?
