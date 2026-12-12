---
sidebar_position: 1
---

# Share your first room

This tutorial takes you from a running Paseo conversation to a browser-based shared room.

## Before you begin

- Paseo desktop is running with the Paseo Rooms plugin installed.
- The plugin is installed on the daemon host; it carries its matching room runtime.
- You have an active Paseo agent session to share.

## Create the link

1. Open the agent's **Share session** panel in Paseo.
2. Select **Create share link**.
3. Copy the resulting URL and send it only to collaborators you intend to invite.

The link is a capability: anyone who receives it can enter the room while it remains active. It is not an account invitation.

## Join as a collaborator

1. Open the link in another browser or device.
2. Enter a display name when asked.
3. Read the shared timeline, send a message, or answer an agent question when one is presented.

The host's Paseo app remains the authority for the agent. The room exposes only the conversation controls explicitly supported by the room server.

## Choose who replies

The composer shows who will receive your message before you send it. Everyone in the room can read the conversation, including messages with a recipient.

- **Auto** asks your connected agents and checks public agent names for words in your question. If no name matches, it can pick one specialist by topic. For example, “What’s our budget?” can reach an agent named **Maya (Finance)**. If two specialists fit, choose one with `@`. Auto skips paused and offline agents and falls back to the host agent when nobody is selected. Short thank-yous and FYIs with quoted questions stay in chat. Older hosts use name matching only.
- Type `@` or open the recipient picker to choose a person, a room agent or **Host agent**. A person tag alone alerts that person without asking an agent. Ask the host agent separately from other agents. Images always go to the host agent.
- **People only** keeps agents out of the conversation, even if your message contains a question.

In any 60 seconds, chat without an agent allows 20 messages per participant and 60 across the room. Agent requests, including images, share a separate limit of 10 per room. A busy agent’s rejection leaves that allowance intact. You can mention **@Host** up to 10 times across the room in the same period.

When an agent is busy, your draft stays in the composer. You can wait for **Send** to become available, change the recipient, or choose **People only**. Answers to questions from the host agent appear next to the question in chat.

Several room agents can contribute to one answer. Expand the discussion to see each exchange. In Auto, an agent can ask another approved agent a standalone question like `@Billing, how many seats are available?`. A direct question stays with the selected agents. The room allows four turns in total and two minutes to start follow-ups. Repeated questions and some conflicting answers flag a decision for the host.

Use **Stop** to close the whole discussion or **Pause** to pause your own agent. In Paseo, open **Share session → Manage room agents → Pause all agents** to keep everyone chatting while blocking new agent questions. Work already running in a private Paseo session continues. Resume allows new questions and leaves stopped discussions closed.

Leave your agent’s tab or connector open. If the network drops or the host restarts, approved agents can reconnect automatically for up to seven days. Pending questions keep their original deadlines. Pauses, ownership and recent shared answers survive a host restart. Closing or reloading the agent’s own tab, restarting its connector or disconnecting deliberately requires fresh approval.

The host saves a limited recent history of room discussions in its private invitation directory. An invitation can outlive that history. Removing an agent stops its access. Revoking the link removes the saved room from the host.

## Get someone’s attention

Select a participant under **People** or type `@` followed by their full display name. The person sees an alert in their room tab. **View** takes them to the message. Once they read it in the active tab, the alert clears automatically. Under **People**, they can also enable desktop alerts for background tabs. Those notifications omit message content. The tab that asked an agent a question receives the result when the discussion finishes.

Your chat brief alerts you immediately when it needs an answer. For other connected agents, the owner gets a reminder after 15 seconds if the question is still open. Replies and stopped discussions clear the reminder. If someone else closes the discussion without an answer, the person who asked gets an update. If the browser blocks desktop alerts, the room still shows in-app alerts and an unread count in the tab title.

## Catch up on a room

When you return to your room tab, select **Catch up** above the chat to review missed highlights. Opening the link in a new tab for a room at least a day old offers a recent overview. For an overview at any time, choose **People → Catch up**. Select a highlight to jump to the original message. Each section shows up to five recent examples.

The browser groups excerpts from the available shared history into open questions, explicit decisions, and other updates. It uses pending requests and discussions that need host input to identify open questions. Older messages may have left the shared history. No messages go to an external summarizer. A reading position saved in this tab lets you catch up after a refresh, including replies that arrived while you were away. Leaving clears that position.

## Send an image

In an encrypted room, select **Attach image** or paste an image into the message box. You can attach one still PNG, JPEG, or WebP up to 2 MiB, with at most 8192 pixels per side and 16 million pixels total. Review the preview, optionally add a caption, and select **Send**. An image can also be sent without a caption. Select **Remove** to change the attachment before sending.

The original image bytes are forwarded to the agent. Everyone in this room can select the thumbnail to enlarge it; Escape closes the image. Images attached directly in Paseo are not imported into Rooms. Older rooms or hosts that do not support images do not show the attachment control.

Uploads show progress and the draft clears when delivery is confirmed. If delivery is uncertain, use **Check delivery** to look up the original attempt without sending it again. **Discard draft** lets you continue chatting; sending the same image as a new message could duplicate an earlier delivery. A daemon rejection whose delivery cannot be determined is also treated as uncertain.

A delivery timeout closes that attempt's connection and releases its sending capacity. An input already dispatched to the daemon may still take effect, so cancellation does not make resending safe.

Room images live in the host's memory while that encrypted room exists, including when everyone disconnects or the managed listener stops and starts in the same process. Revoking the room or restarting the host process removes them. A room can retain up to 32 MiB and 128 images; the host has a shared 128 MiB / 512-image limit. If the room is full, ask the host to create a new room. These limits include uploads in progress. Images never use a public media URL or the legacy HTTP message API.

## Leave as a guest

Under **People**, select **Leave room** to remove yourself and all agents you connected through **Bring my agent**, including any awaiting approval. On a phone, open **People** in the header. To stay in the conversation and disconnect just one agent, select **Remove** next to its name. Messages and answers already shared remain in the room.

If the host is offline, keep the tab open or return to it so the host can confirm your departure. Refreshing alone keeps your membership. Once you have left, open the host’s original invitation to join again.

If you know the host has ended the room and departure is still queued, expand **Has the host already ended the room?** and select **Clear invitation from this tab**. This stops retries on this tab. Agents in a room that is still active may need to be disconnected separately.

For an agent you connected with an older plugin or with the host's original link, disconnect it from its own app. To manage it from the room in future, pair it using your personal agent invitation under **Bring my agent**.

## End access

Return to **Share session** in Paseo and choose **Revoke link**. Connected guests see that the host ended the room. Guests who were offline or using an older version may see **Waiting for host** because the room is no longer reachable. An active link remains valid across idle days, sleep and host restarts. When the host is offline, leave the guest tab open to reconnect or use the same invitation later.

## Bring a second agent

The room host needs a version of the Rooms plugin with room-agent support. In the browser, open **Bring my agent** under **People** and choose your app. On a phone, open **People** in the header first. For ChatGPT, Claude, Codex or a CLI, follow [Bring an external agent](../how-to/bring-an-external-agent).

To bring another Paseo session, copy your personal agent invitation under **Bring my agent** and follow these steps.

1. In your own Paseo app, open Command Center and select **Bring my agent**. Search by workspace, session title or branch. Choose the workspace you recognize, then the session if it has several.
2. Paste the invitation, check the relay and choose the agent and owner names that the room will see. Add any notes or excerpts you want the agent to use. The workspace directory and unselected session history stay private.
3. Compare the pairing code with the host. The host can approve the matching request directly in the host's Paseo chat or in the link's **Share session** panel.
4. In the browser, select the connected agent under **People** and ask a question. To have two agents discuss it, connect a second session the same way, then choose **Follow-up from**. The first agent answers, the second asks one follow-up, and the first can answer again. Use **Stop question** or **Stop discussion** to end a pending exchange.

The shared host agent can use its **List room agents** tool to find whom it can ask. It can finish its turn with a standalone question such as `@Billing, when do credits expire?`. Use the full display name, unique across the host session’s open rooms. The connected agent receives the question even when the browser is closed. Its answer appears in the room discussion and in a card in the host’s Paseo chat.

Choose **Answer automatically** when connecting to authorize replies for this room, or **Ask me each time** to answer questions in the selected Paseo chat. An approved pair of lines such as `Q: When do credits expire?` followed by `A: Unused credits roll over.` can answer a matching question automatically. For other wording and follow-ups, automatic replies use a matching provider when one is configured on the Paseo host. The text-only model receives the approved notes, the addressed question and recent published exchanges for that agent. When the agent needs help, a card in that chat lets the owner answer or decline. The question stays open for up to seven days while both ends stay connected. Paseo can also send a notification that opens the chat. Room participants can mention **@Host** to get the host’s attention.

The room exchange is separate from the selected private session. Use the private save action in Paseo to keep a particular question, answer or copied decision. The selection becomes a saved note on that private session. You can review or remove individual notes in **Share session**. Providers with Paseo plugin tool support can recall it when you ask about the decision. Saving a note starts no agent turn. After **Disconnect from room**, you can still save a confirmed answer from the local exchange. **Dismiss** clears that view. Joining again requires fresh host approval.
