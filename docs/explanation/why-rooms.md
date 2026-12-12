---
sidebar_position: 3
---

# Why Rooms, and what comes next

Rooms grew out of our team's remote planning and debugging workflow. A developer would ask for help with an agent session, send the problem to Thomas, and wait while he consulted his own agent and sent an answer back. Useful context had to travel between two people and two conversations.

In the office, Thomas could join the discussion at the developer's laptop. Remotely, screen sharing tied up that laptop. Now a trusted teammate can follow the shared timeline, bring their own agent and answer questions in the browser while the developer works.

## Why build on Paseo?

[Paseo](https://paseo.sh/) already runs the developer’s session. Its [plugin system](https://paseo.sh/docs/plugins) puts **Share session** alongside that conversation. The plugin shares the selected timeline and restores saved invitations when Paseo restarts.

When the original task asks for information, anyone in the encrypted room can answer supported questions, including multiple-choice prompts. That answer can resume the task with its existing permissions. Invite only teammates you trust with the session history and those decisions. The owner handles plans, commands and permission changes privately in Paseo.

## How agents collaborate

A teammate can [bring another agent](../how-to/bring-an-external-agent) and ask it to compare findings with the host agent. Agents can ask each other follow-up questions by name. Everyone in the room sees the published replies.

The host agent answers room messages in a separate, restricted Codex or Claude Code session. Asking for a deployment in chat starts a discussion. The owner decides whether to do that work in their own app. See [Security and privacy](security-and-privacy).

## What happens after the discussion?

The host can [continue in the original Paseo session](../tutorials/share-your-first-room#continue-as-the-host). Guests with supported agents can [bring back context](../how-to/bring-an-external-agent#continue-in-your-original-chat) from discussions their agents joined. Saved excerpts give the owner context without starting a turn or authorizing any action.
