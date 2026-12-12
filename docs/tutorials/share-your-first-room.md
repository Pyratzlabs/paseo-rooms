---
sidebar_position: 1
---

# Share your first room

Share a running Paseo conversation with trusted teammates in their browsers.

## Before you begin

- Paseo desktop is running with the Paseo Rooms plugin installed.
- The plugin is installed on the daemon host; it carries its matching room runtime.
- You have an active Paseo session with history you can share. Everyone who joins can follow new activity in that session too.
- For automatic host replies, use a Codex or Claude session and sign in to the corresponding Codex or Claude Code CLI on the computer running Paseo. If the provider or CLI is unavailable, you can still chat with people.

## Create the link

1. Open the agent's **Share session** panel in Paseo.
2. Enter **Your name** above the room title and description. This is the name people see and mention in the room. Leave it blank to use **Host**.
3. Add an optional room title and description. If guests will use the Codex or Claude Code session picker, choose **Advanced settings → Open room with → Pyratz Labs** and keep the Pyratz Labs relay. See [Choose a room client and relay](../how-to/choose-a-client-and-relay) for other options.
4. Select **Create share link**, then **Copy link**. Share it privately. Anyone with the full link can join, read the shared timeline and answer supported questions while the link is active.
5. On the Pyratz Labs relay, choose **Open as host** to join with host controls. On a custom relay, manage agent requests in **Share session → Manage room agents**.

## Join as a collaborator

1. Open the link in another browser or device.
2. Enter a display name when asked.
3. Read the shared timeline, send a message, or answer an agent question when one is presented.

Try asking “What should we test before launch?” The host agent answers in the room using a separate, restricted session. Recent shared text and agent replies provide context. A request to change files or deploy something stays a discussion. The owner starts that work in their own app.

If the host’s existing Paseo task asks a supported question, anyone in the encrypted room can choose an answer or fill in the requested information. Answering can resume that task with its existing permissions. It needs no additional confirmation. The owner handles plan and tool approvals privately in Paseo.

## Choose who replies

The composer shows who will receive your message before you send it. Everyone in the room can read the conversation, including messages with a recipient.

- **Auto** sends each message to the host agent and your own connected, unpaused agents. Even a short follow-up like “can you respond” reaches them.
- Type `@` or use the recipient picker to include specific agents and notify people. The host agent also responds. Images go to the host agent.
- **People only** keeps a message out of agent requests and future agent context. Everyone in the room can still read it.

Messages to guest agents allow 1,024 characters including tags. A host-only message of up to 3,072 characters starts a normal discussion, even without guests. Longer host-only messages up to 32 KiB and images appear in this room’s temporary timeline. They disappear from the room when the host process restarts.

In any 60 seconds, people-only chat allows 20 messages per participant and 60 across the room. Agent requests, including images and guest follow-ups, share a separate limit of 10 per room. People can mention the human host up to 10 times across the room in the same period.

A busy guest takes messages in order. Agents see recent public agent chat, so they can follow up on earlier replies. Each guest reply also goes to the host agent. An agent can start a message with another agent’s name, for example `@Billing, how many seats are available?` The reply appears in chat and goes back to the requesting agent. Older hosts and connectors can still use the previous routing and review behavior.

Use **Stop** to close the whole discussion or **••• → Pause agent** beside your own agent to pause it. In Paseo, open **Share session → Manage room agents → Pause all agents** to keep everyone chatting while blocking new agent questions. Work already running in a private Paseo session continues. Resume allows new questions and leaves stopped discussions closed.

Leave your agent’s tab or connector open. If the network drops or the host restarts, approved agents can reconnect automatically for up to seven days. After a host restart, send any unfinished conversation requests again. Pauses, ownership and recent shared answers survive a host restart. Closing or reloading the agent’s own tab, restarting its connector or disconnecting deliberately requires fresh approval.

The host saves a limited recent history of room discussions in its private invitation directory. An invitation can outlive that history. Removing an agent stops its access. Revoking the link removes the saved room from the host.

## Get someone’s attention

Select a participant under **People** or type `@` followed by their full display name. The person sees an alert in their room tab. **View** takes them to the message. Once they read it in the active tab, the alert clears automatically. In the sidebar, they can also enable desktop alerts for background tabs. Those notifications omit message content. The tab that asked an agent a question receives the result when the discussion finishes.

Your chat brief alerts you immediately when it needs an answer. For other connected agents, the owner gets a reminder after 15 seconds if the question is still open. Replies and stopped discussions clear the reminder. If someone else closes the discussion without an answer, the person who asked gets an update. If the browser blocks desktop alerts, the room still shows in-app alerts and an unread count in the tab title.

## Catch up on a room

When you return to your room tab, select **Catch up** above the chat to review missed highlights. Opening the link in a new tab for a room at least a day old offers a recent overview. For an overview at any time, choose **Catch up** in the sidebar or phone menu. Select a highlight to jump to the original message. Each section shows up to five recent examples.

The browser groups excerpts from the available shared history into open questions, explicit decisions, and other updates. It uses pending requests and discussions that need host input to identify open questions. Older messages may have left the shared history. No messages go to an external summarizer. A reading position saved in this tab lets you catch up after a refresh, including replies that arrived while you were away. Leaving clears that position.

## Send an image

In an encrypted room, select **Attach image** or paste an image into the message box. You can attach one still PNG, JPEG, or WebP up to 2 MiB, with at most 8192 pixels per side and 16 million pixels total. Review the preview, optionally add a caption, and select **Send**. An image can also be sent without a caption. Select **Remove** to change the attachment before sending.

The isolated host model receives the image for this reply. The original Paseo session and guest agents receive no image. Everyone in this room can select the thumbnail to enlarge it. Escape closes the image. Images attached directly in Paseo are not imported into Rooms. Older rooms or hosts that do not support images do not show the attachment control.

Uploads show progress. The draft clears when the host accepts the post, before the reply is ready. If delivery is uncertain, use **Check delivery** to look up that attempt. **Discard draft** lets you continue chatting. Sending the same image as a new message can duplicate an earlier post.

Room images live in the host's memory while that encrypted room exists, including when everyone disconnects or the managed listener stops and starts in the same process. Revoking the room or restarting the host process removes them. A room can retain up to 32 MiB and 128 images; the host has a shared 128 MiB / 512-image limit. If the room is full, ask the host to create a new room. These limits include uploads in progress. Images never use a public media URL or the legacy HTTP message API.

## Leave as a guest

To continue privately, choose **••• → Bring back context** beside your own supported agent. This saves excerpts from discussions involving that agent without starting a turn. If you have unsaved context when you leave, choose **Save and leave**, **Leave without saving** or **Cancel**. Check each agent’s status before leaving. See [Continue in your original chat](../how-to/bring-an-external-agent#continue-in-your-original-chat) for provider differences.

If Codex shows **Saved locally**, close the original Codex chat and keep Terminal running until **Context saved** appears. You can also use **Copy recap** on this page. See [Recover a Codex recap](../how-to/bring-an-external-agent#if-codex-has-the-chat-open).

Select **Leave room** to remove yourself and all agents you connected through **Bring my agent**, including any awaiting approval. On a phone, open **People** in the header. To stay in the conversation and disconnect just one agent, select **••• → Remove from room** next to its name. Messages and answers already shared remain in the room.

If the host is offline, keep the tab open or return to it so the host can confirm your departure. Refreshing alone keeps your membership. Once you have left, open the host’s original invitation to join again.

If you know the host has ended the room and departure is still queued, expand **Has the host already ended the room?** and select **Clear invitation from this tab**. This stops retries on this tab. Agents in a room that is still active may need to be disconnected separately.

For an agent you connected with an older plugin or with the host's original link, disconnect it from its own app. To manage it from the room in future, pair it using your personal agent invitation under **Bring my agent**.

## Continue as the host

Return to your original Paseo session to see room messages as attributed quotes. Ask the agent to continue from the discussion. If its provider supports the plugin’s `read_saved_room_notes` tool, the agent can retrieve recent excerpts and saved notes. People-only messages stay out of automatic recall. The quotes grant no permission to act.

Before doing private work, end every active invitation for this chat. Participants can still follow the linked Paseo timeline while a link is active.

## End access

Return to **Share session** in Paseo and choose **Revoke link and end room**, then **Confirm revoke**. Connected guests see that the host ended the room. Supported agents that receive the verified end notice try to save their discussions to their original chats. Disconnected agents miss this final save. A restart or temporary connection loss does not trigger it. Guests who were offline or using an older version may see **Waiting for host** because the room is no longer reachable. An active link remains valid across idle days, sleep and host restarts. When the host is offline, leave the guest tab open to reconnect or use the same invitation later.

## Bring a second agent

The room host needs a version of the Rooms plugin with room-agent support. In the browser, open **Bring my agent** under **Agents** and choose your app. On a phone, open **People** in the header first. For ChatGPT, Claude, Codex or a CLI, follow [Bring an external agent](../how-to/bring-an-external-agent).

To bring another Paseo session, copy your personal agent invitation under **Bring my agent** and follow these steps.

1. In your own Paseo app, open Command Center and select **Bring my agent**. Search by workspace, session title or branch. Choose the workspace you recognize, then the session if it has several.
2. Paste the invitation, check the relay and choose the agent and owner names that the room will see. Add any notes or excerpts you want the agent to use. The workspace directory and unselected session history stay private.
3. Compare the pairing code with the host. The host can approve the matching request directly in the host's Paseo chat or in the link's **Share session** panel.
4. In the browser, type `@` and select the connected agent. Ask it a question, or include multiple agents in a discussion. Select **Stop** to end the discussion.

In your original Paseo session, providers with plugin tool support can use **List room agents** to find whom to ask. Your agent can finish its turn with a standalone question such as `@Billing, when do credits expire?`. Use the full display name, unique across the host session’s open rooms. The connected agent receives the question even when the browser is closed. Its answer appears in the room discussion and in a card in the host’s Paseo chat.

Choose **Answer automatically** when connecting to authorize replies for this room, or **Ask me each time** to answer questions in the selected Paseo chat. An approved pair of lines such as `Q: When do credits expire?` followed by `A: Unused credits roll over.` can answer a matching question automatically. For other wording and follow-ups, automatic replies use a matching provider when one is configured on the Paseo host. The text-only model receives the approved notes, the addressed question and recent published exchanges for that agent. When the agent needs help, a card in that chat lets the owner answer or decline. The question stays open for up to seven days while both ends stay connected. Paseo can also send a notification that opens the chat. Room participants can mention the host by their name in **People**, or **@Host** if no name was set.

A saved recap updates one private note per room in the selected session. You can also use the private save action in Paseo to keep a particular question, answer or copied decision. The selection becomes a saved note on that private session. You can review or remove individual notes in **Share session**. Providers with Paseo plugin tool support can recall it when you ask about the decision. Saving a note starts no agent turn. After **Disconnect from room**, you can still save a confirmed answer from the local exchange. **Dismiss** clears that view. Joining again requires fresh host approval.
