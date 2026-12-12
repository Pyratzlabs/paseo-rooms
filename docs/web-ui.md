# Shared room web UI

## Room chat in 0.3.6

The room link grants access to the shared conversation. Everyone who joins
can read the chat, including **People only** messages. Keep the link private.
The host manages access and approves guest agents. A collaborator can send
messages, connect their own agent and answer supported shared decisions.
Only the host can approve other permissions in Paseo.

The host agent uses the actual shared Paseo session with its existing
permissions. The session receives public guest replies and agent-directed
messages from participants. Review its permissions before opening a room.
Agent providers may process recent public room messages, including messages
originally addressed to another agent.

## Navigation

The room header shows the room title and connection status. Open the title
for room details. The app switcher links to other Pyratz Intelligence apps.
The room sidebar groups **People** and **Agents** and offers **Bring my agent**,
**Catch up**, desktop alerts and **Leave room**. Select a person or agent to
insert a mention and focus the composer. Owners can pause, resume or remove
their own guest agents. Leaving removes the agents attached to that identity.

## Information hierarchy

1. **Conversation** — human messages and assistant output are primary.
2. **Work in progress** — a small persistent indicator when the agent is
   running; streaming text remains in the conversation.
3. **Work detail** — tool calls, todo updates, reasoning, and failures are
   available inline but visually quieter and collapsible when long.
4. **Room status** — connection/reconnection, send errors, rate limiting, and
   host-only permission notices are clear but do not displace the conversation.

## Timeline presentation

For a conversation thread, show the original message once and each published
agent reply beneath it, as plain text in release order. Label the native AI
**Host agent**. The thread’s final answer supplies alerts and catch-up text.
Do not repeat it as a summary. Show pending activity and **Stop** while work
remains. Stopping closes the discussion. Native work already underway can
still finish.

With quick setup, only the owner sees review controls and private drafts.
Automatic replies let Codex or Claude Code publish directly or request review.
After a failure or an automatic usage limit, **Ask** uses the owner’s current
setting and can publish immediately. With automation off, **Ask** produces
a private draft. The owner can edit and choose **Send to room** or decline.

The native Paseo timeline uses the following presentation.

| Paseo item/event                           | First-release presentation                                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `user_message`                             | Right-aligned message card with a participant name. Preserve the existing `[Name]` convention, but never show the prefix as message body.              |
| `assistant_message`                        | Left-aligned Markdown message card. Consecutive live pieces append to one open card.                                                                   |
| `reasoning`                                | Collapsed "Thinking" disclosure by default; show plain text when expanded.                                                                             |
| `tool_call`                                | Compact, collapsible activity row: tool name, outcome/status, and elapsed/updated state where available. Do not dump raw tool input/output by default. |
| `todo`                                     | Compact checklist card, replacing the previous checklist state rather than creating visual noise.                                                      |
| `turn_started` / terminal turn events      | One working indicator; failure/cancellation adds a concise timeline notice.                                                                            |
| `permission_requested`, `kind: "question"` | First-class decision card. Render safe top-level actions when present, or structured `AskUserQuestion` prompts with choices and an Other field.        |
| `permission_requested`, `kind: "plan"`, `ExitPlanMode` | First-class plan card: safe plan Markdown plus exactly Reject / Implement. |
| other `permission_requested` kinds         | Prominent non-actionable notice: "The host must respond in Paseo."                                                                                     |
| unknown future item                        | Safe, quiet generic activity row; never fail the whole renderer.                                                                                       |

Markdown must be rendered from a safe, allowlisted subset. Raw HTML, script
URLs, and untrusted link schemes are never rendered. External links open in a
new tab with `noopener noreferrer`.

## Agent questions and plan-mode decisions

Paseo models an interactive question as a structured pending permission request
with `kind: "question"`. Some providers expose a whitelisted action set;
Claude Plan Mode's `AskUserQuestion` instead carries one or more prompts in
`input.questions`, each with choices and optional multi-select behavior. It is
not reliable to infer choices from Markdown bullets. A room must therefore
render this protocol data as a **decision card** rather than attempting to parse
assistant prose.

- Show the agent's title/description and supplied action labels, or project
  only the safe question text, headers, option labels/descriptions, and Other
  capability from `AskUserQuestion`. Do not expose arbitrary `input`, `detail`,
  or metadata fields.
- A decision is disabled after one submission and resolves in the timeline as
  answered, superseded, or unavailable.
- On reconnect or page load, show still-pending questions from the
  authoritative agent snapshot, not just socket events seen by this browser.
- If another client answers first, reconcile to the resolved state without
  treating it as an error.
- Preserve a conventional free-text composer as the fallback for ordinary
  textual questions.

`ExitPlanMode` is a separate, intentionally narrow shared capability. A room
may show its plan Markdown and let a collaborator choose its daemon-supplied
**Reject** or **Implement** action. This starts the agent's approved plan, so
the card must make that consequence clear. No other `kind: "plan"` request is
projected, and the browser cannot edit the plan, add feedback, or request
additional permissions.

### Authority boundary

Only `kind: "question"` and the exact `kind: "plan"` / `name:
"ExitPlanMode"` contract are eligible for a collaborator answer. `tool`,
other `plan`, `mode`, and `other` requests remain host-only in Paseo. Plan
execution can make changes on the host machine; it is therefore an explicit,
visibly labelled shared decision rather than a general permission bridge.

The server must resolve a question only after all of these checks:

1. The room token maps to the agent that owns the pending request.
2. The request is still pending and is either a `question`, or the exact
   `ExitPlanMode` plan-approval request.
3. A submitted action ID occurs in that request's current allowed action set,
   or every
   submitted plan-question choice occurs in the current prompt at its submitted
   index.
4. The response is an allow/deny response with that selected action ID, or a
   server-rebuilt `updatedInput` containing the original `AskUserQuestion`
   input and validated answers. The browser cannot supply arbitrary tool input,
   permissions, metadata, or a different agent ID.

The browser receives a small question DTO, not raw Paseo permission objects.
The endpoint needs an idempotency/concurrency policy: the first successful
resolution wins; a stale second answer returns a harmless conflict/resolved
state and the UI re-syncs.

## Composer

Check the recipient preview before sending. With a host advertising
`collaboration.conversation`, delivery depends on the selected mode and
recipients. The sender can write in any language.

- **Auto** includes the host agent and the sender’s connected, unpaused agents.
- **Tagged** includes the host agent and only the tagged guest agents. Tagging
  a person requests a notification. **@Host** alerts the human host. Choose
  **@Host agent** alone to address just the AI. Resolve ambiguous, missing
  or stale tags before sending. Busy agents queue turns. An explicitly tagged
  offline guest can receive its turn after reconnecting.
- **People only** keeps this message out of current and future agent context.
  Select it after tagging a person to notify them without asking an AI.
  A host pause also switches chat to people only.
- Messages to guests allow 1,024 characters including tags. People-only
  messages allow 3,072. Native messages allow 32 KiB. Images go to the
  host agent and cannot accompany people or guest tags.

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
room details and history separately.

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
