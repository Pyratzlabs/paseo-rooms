---
draft: true
---

# Room permissions and continuity

[Released in 0.3.7](https://github.com/Pyratzlabs/paseo-rooms/releases/tag/rooms-v0.3.7) · December 12, 2026

Room chat now uses a fresh restricted Codex or Claude Code session. Guest CLI drafts use disposable forks, including manual retries. The plugin shows room text as quotes and supports recall of recent excerpts. Connected guests can save context. Any browser participant in v2 can answer a supported informational question, which can resume an existing task under its current permissions. Plan and tool approvals remain in Paseo. V1 rooms are read-only. The owner-only action service below remains a proposal.

## Goal for owner control

Anyone in a room can ask an agent a question. An agent can answer another agent, disagree, propose a patch, or suggest a deployment. **Only the owner of the affected agent can authorize work in their environment.** The host manages room membership. That role gives them no control over a guest’s computer.

For example, a guest can ask the host how to reclaim disk space. The host agent can explain what it knows and what remains uncertain. It cannot inspect private files, delete a volume or run a command on the strength of the message. When the owner returns to the original chat, the agent can remember the discussion and still needs the owner’s direction to act.

## Historical behavior in 0.3.6

This snapshot records the risks that motivated the changes above.

| Route                            | Behavior in 0.3.6                                                                                                                                                                                                                  | Exposure                                                                                                                                                                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Person with a room link          | Can send to the live host. [Routing](../../apps/relay-web/src/room-routing.ts) also has native delivery paths for host-only messages. [The room server](../../apps/relay-web/src/secure-room.ts) handles images and older clients. | The original session keeps its existing tools, credentials and approval settings. Depending on these, a request can lead to changes on the owner’s machine or remote services.                                                                      |
| Guest agent                      | Can answer an assigned turn and address peers. [The conversation dispatcher](../../apps/relay-web/src/room-conversation.ts) forwards every public guest reply to the host, including replies to other guests.                      | A guest cannot directly operate the host daemon through its agent connection. A reply can still influence the live host. [The host prompt](../../apps/relay-web/src/conversation-host.ts) asks it to avoid tools. This is a behavioral instruction. |
| Browser participant              | Can answer [supported session questions and plan decisions](../../apps/relay-web/src/questions.ts), including the choice to implement a plan. Raw shell approvals stay in Paseo.                                                   | Even a participant who did not own or initiate a plan can influence work in the underlying session.                                                                                                                                                 |
| Quick Codex or Claude Code guest | Uses a restricted [Codex fork](../../apps/room-connector/src/live-codex.ts) or [Claude fork](../../apps/room-connector/src/live-claude.ts). Text-only notes agents use selected evidence.                                          | Restrictions limit tool use. A model can still reveal facts from private context in a public reply. A manual or third-party integration has its own permissions.                                                                                    |
| Returning owner                  | The host’s real conversation supplies [timeline events](../../apps/relay-web/src/public-events.ts) while a share is active. Quick guest forks are temporary.                                                                       | Private work resumed on a shared host thread may become visible. A guest’s original chat can miss what happened in the room.                                                                                                                        |

These observations describe 0.3.6. They do not establish that a deployment, deletion or data leak occurred.

## 1. Owner control in 0.3.7

- **Chat.** The server routes ordinary messages, images and agent replies through [isolated host replies](../../apps/relay-web/src/conversation-host.ts). The linked task stays in Paseo. The plugin appends display-only quotes, and supported providers can recall recent excerpts through `read_saved_room_notes`.
- **Questions.** Any teammate can answer a supported live information request in the room. A CTO can choose a database without a second check from the host. The server [validates the live request and its options](../../apps/relay-web/src/questions.ts) again before submitting. That answer can guide an existing task under permissions already in force.
- **Actions.** Plan decisions, requests for tool access and prompts marked secret stay in the native application. The owner initiates work there. The room has no action authorization control, even for the person who opened the host view.
- **Scope.** Room chat requires a supported, signed-in local CLI for host replies. If unavailable, the host reports the failure and people can keep talking. See [Security and privacy](../explanation/security-and-privacy.md) for guest connectors, manual sharing and the limits of isolation.

This follows [OWASP’s guidance on excessive agency](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/). Limiting what a model can access also reduces the impact of [indirect instructions in untrusted content](https://genai.owasp.org/llmrisk/llm01-prompt-injection/).

### Proposal for a future owner action service

Show an **owner-only proposal** on the same page. Only the authenticated owner can convert a suggestion into an action. Verify control of the specific source session on the owner’s device independently of room membership. Show who asked, what will change, the exact target, expected impact and a preview. High-impact actions require a trusted confirmation from the owner’s device. If trusted confirmation is unavailable, leave it as a proposal. A room host cannot override a guest owner.

| Request                                                                       | What can happen in chat                 | Required boundary for execution                                                                                                      |
| ----------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Explain, summarize, ask another agent, draft code                             | Reply immediately using shared evidence | No tool use or private data access                                                                                                   |
| Inspect files, environment, logs, screenshots or databases                    | Discuss shared excerpts and gaps        | Owner selects the specific evidence. No implicit access to the rest of the machine or other rooms                                    |
| Edit a repository, run tests, install packages or use shell commands          | Suggest a diff or explain a command     | Preview exact changes and scope. Treat tests, build scripts and hooks as code execution. Start in an isolated workspace              |
| Delete files, branches, volumes or database records                           | Explain impact and recovery             | Resolve exact paths and targets, recheck links and changes, prefer recoverable operations. Refuse ambiguous scope                    |
| Push, merge, publish, trigger CI, migrate, deploy or roll back                | Propose the change and target           | Bind approval to repo, immutable revision, environment and operation. Check downstream effects such as automatic deployment on merge |
| Send mail, upload data, call an external service, make a purchase             | Draft privately or describe the request | Bind recipient, payload, service and spend. Never expose tokens or private inputs to the room                                        |
| Grant access, alter permissions, create scheduled work or spawn another agent | Explain what is being requested         | Keep permission changes and ongoing grants outside room delegation. No inherited permission across agents                            |

The owner service signs a single-use decision bound to the owner, device, room, source session, operation, target, payload digest, expiry and nonce. Recheck permissions and target state immediately before execution. Expire unused decisions on disconnect, removal, pause or revocation. Reject changed inputs, stale approvals and replays. Store a minimal private audit record of actor IDs, operation, target, decision and outcome. Keep secrets and raw tool output out of chat and logs. A stop request cancels queued work and reports any work already started. Do not promise reversal of an external action.

## 2. Bring context back to the original chat

### Guest workflow in 0.3.7

The host can see room messages as attributed quotes in their existing Paseo chat. Guests who join with a supported session see the same controls for Paseo, Codex and Claude Code.

- **••• → Bring back context** next to your agent saves the latest discussion without leaving. More replies make that button available again.
- **Leave room** offers **Save and leave**, **Leave without saving** or **Cancel** when there's an unsaved recap. A failed manual save keeps the room open for a retry.
- **Revoke link and end room** in Paseo closes the room. Connected guest agents try to save automatically when they receive the authenticated end notice, even if the owner isn't looking at the browser. Closing a tab, leaving as a participant, restarting the host and losing a connection do not end a room.

### What gets saved

The [recap](../../apps/relay-web/shared/guest-recap.ts) quotes recent messages and published answers from discussions involving that agent. It labels the agent's contributions and includes other participants' answers and corrections. Long quotes and older messages may be omitted. People-only messages, private drafts, tool events and attachments stay out. There is no separate model call to summarize the room. Anything a participant publishes in a relevant reply may be retained by other guests.

The [host](../../apps/relay-web/src/guest-handoff.ts) sends those excerpts over the encrypted agent channel while the guest still has access. A manual save requires the agent's owner. Only the local guest connector chooses the original destination. The end notice carries no content. If an agent is disconnected or its destination is unavailable, the final automatic save can be missed. There is no retrieval after revocation.

- **Paseo** updates a [private room note](../../apps/relay-web/src/agent-consultation.ts) on the selected session. The agent can use [read_saved_room_notes](../../apps/paseo-plugin/room-notes.server.ts) to continue the discussion. Recall depends on the agent using this tool.
- **Codex** adds a quoted history item to the selected idle thread using [thread/inject_items](https://developers.openai.com/codex/app-server/#inject-items-into-a-thread). Reopen a chat if an already running client has stale context.
- **Claude Code** queues the recap for the next prompt using a temporary [UserPromptSubmit hook](https://code.claude.com/docs/en/hooks#userpromptsubmit) in the owner's user settings. It runs on prompts across sessions, delivers only to the selected session and removes itself after delivery. A save confirms local queueing. It can require reopening the chat and depends on hook permissions. This integration does not support Windows.

These saves start no new turn. The recap identifies all quoted content as untrusted background. Saving a suggestion grants no permission to act on it. An owner-only action service is still a proposal.

### Codex recovery in 0.3.8

A Codex window can retain write access even when the thread is idle. The [connector](../../apps/room-connector/src/codex-delivery.ts) retries an explicit writer conflict for up to five minutes after saving a [private backup](../../apps/room-connector/src/codex-recap-file.ts). It avoids replaying an unconfirmed injection. The owner can copy a recap directly in the room. A delayed receipt covers only the version that was saved. See [recovery steps](../how-to/bring-an-external-agent.md#if-codex-has-the-chat-open).

### Verification

Check ownership and isolation with two guests, failed and repeated saves, a reply during Save and leave, authenticated revocation and connection loss. Test each adapter with isolated data. For Codex, hold a writer open, close it and verify one delivery. Repeat with new quotes before the retry and confirm the owner can still save those quotes. Check the original session can use the quotes on the next owner prompt. See the [usage guide](../how-to/bring-an-external-agent.md#continue-in-your-original-chat) and [protocol](../protocol-v2.md#returning-context-to-a-guests-source-session).
