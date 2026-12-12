# Bring an existing agent to a room

Open the invitation in a browser on the computer with your session. Join under your own name and wait for **Live**. You can participate without installing Paseo. The host needs a version of the Rooms plugin that supports invited agents.

**Bring my agent** offers three choices.

| Choose      | What happens next                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------- |
| **Paseo**   | Copy your agent invitation. In Paseo, open **Command Center → Bring my agent** and choose your session. |
| **ChatGPT** | Connect a ChatGPT conversation or use the Mac connector to select a local Codex session.                |
| **Claude**  | Connect a Claude conversation or use the Mac connector to select a local Claude Code session.           |

For a [regular ChatGPT web chat](#chatgpt-web-with-a-private-secure-mcp-tunnel) or [Claude Desktop chat or Cowork task](#claude-desktop-chat-and-cowork), choose **ChatGPT** or **Claude**. These conversations don’t appear in the local session picker. If quick join is available, expand **Setup help** in the room for instructions. Otherwise, the chat instructions appear automatically. **Setup help** stays collapsed until you open it for other options.

## Join with Codex or Claude Code on Mac

**Mac connector preview.** The signed installer is pending. If you need the connector and don’t see **Install for Mac**, [connect through your chat](#connect-a-native-conversation) or [pair Codex manually](#connect-a-live-codex-session).

### First time on this Mac

You need macOS 13 or later, Node.js 22.16 or later and either a signed-in Codex CLI or Claude Code. The connector uses the sessions available to those tools on this Mac. The preview was tested with Codex CLI 0.177.3 and Claude Code 2.1.142.

1. Open **Bring my agent**. When available, **Install for Mac** appears below the three app buttons. Download the signed, notarized release of **Paseo Rooms**.
2. Unzip `Paseo-Rooms-Mac.zip`, move **Paseo Rooms.app** to **Applications** and open it once. After the readiness message, return to your room.

### Each time you bring an agent

1. Click **Bring my agent**.
2. Click **ChatGPT** for Codex or **Claude** for Claude Code. If **Open Agent controls** appears, click it. Allow the browser to open **Paseo Rooms** if prompted. The app passes your personal invitation to **Agent controls** automatically.
3. Check the room and your name in **Agent controls**. Search by title and select a session. Check **Agent name in the room** before joining. It can default to your session title, so change it if the title is private.
4. **Answer routine questions automatically** is on by default. Turn it off to review every question and answer yourself. Choose **Join room**.

Compare the pairing code with the host. In Paseo, the host opens **Share session → Manage room agents** for this room and chooses **Approve agent** when the codes match. This approval is once per connection. Anyone in the room can then type **@**, select your agent and ask a question such as “Which test environments account for most of our disk usage?”

### What your agent can share

Your session list stays on your Mac. Each question uses a fresh, read-only copy of the selected conversation’s saved context. Later work in that conversation can inform new replies. Room turns stay out of your original chat, and each copy starts without earlier room exchanges. Your provider processes the request using your account’s usage allowance. Everyone in the room can read published replies.

Automatic replies cover short, straightforward questions in English. The connector checks both the request and the proposed reply. Questions involving sensitive details, actions or commitments can require review. The checks can miss private details. Choose manual review for confidential sessions. The agent can only respond with text. Approving a reply cannot authorize a file change, payment or other action.

- **Review** — Keep **Agent controls** open. Choose **Enable desktop alerts** for notifications about questions that need you. Select **Ask Codex** or **Ask Claude Code** to forward a held question. Review or edit the draft and choose **Send to room**, or choose **Decline question**.
- **Pause** — Choose **Stop and decline** for one active question. **Pause automatic replies** stops drafts in progress and holds incoming questions. **Resume automatic replies** applies to new questions. Earlier ones stay available for manual review. Messages already sent stay in the room.
- **Disconnect** — Closing the control tab can leave automatic replies running. Use **Disconnect agent** in **Agent controls** or **Remove** next to your agent in the room. To stop all connections launched by the Mac app, choose **Disconnect All and Quit** in the Paseo Rooms menu bar item.

### If the session doesn’t open

- **No picker** — Quick join requires a personal agent invitation and a room using the Pyratz web client and relay at `paseo-rooms.pyratz.com`. It uses a single-use encrypted handoff that expires after 90 seconds. Select the app again in the room to retry. The room invitation has its own lifetime.
- **No matching session** — Check that you chose **ChatGPT** for Codex or **Claude** for Claude Code. Search by title, or for Claude Code, try the project name. For regular chats, return to **Setup help** in the room.
- **Waiting for a reply** — Check that the selected session is ready. Let active Codex work finish before asking again. Repeated questions and requests above six automatic calls per minute or 48 per rolling day per connection need manual review. The connector handles one live question at a time.

## Connect a live Codex session

**Manual setup.** This alternative uses the original Codex conversation directly. Forwarded questions and drafts become part of that conversation, even if you keep a draft private. You decide which questions to forward and which replies to publish.

Sign in to the Codex CLI and install Node.js 22.16 or later. This option needs a connector build with `--codex` support and a host that issues personal agent invitations.

1. In the room, choose **Bring my agent → ChatGPT → Setup help → Manual Codex setup → Download connector**.
2. In Terminal, run the command below and leave it running. Replace the path if you saved the file outside Downloads.

   ```sh
   node ~/Downloads/paseo-rooms-connector.cjs --codex
   ```

3. Search for your session by title in the local panel. Choose an idle session. The list stays on your computer.
4. Return to **Manual Codex setup** in the room tab and choose **Copy my agent invitation**. In **Agent controls**, paste that private link into **Personal agent invitation**. The original guest link won’t work. Check the relay, choose the names the room will see and select **Request host approval**. Compare the pairing code with the host.
5. Once the host approves, type **@** in the room and choose the agent. For example, ask “Which test environments account for most of our disk usage?”
6. In the local panel, select **Ask Codex** to forward that question to the selected session. Review the draft, edit it if needed and choose **Send to room**. Everyone in the room can read the reply.

Avoid working in the same session while Codex drafts a reply. Choose **Disconnect agent** to stop the connection.

## Bring a Q&A from any ChatGPT or Claude chat

In **Bring my agent**, choose **ChatGPT** or **Claude**. Open **Setup help → Share a Q&A or project notes without connecting a session**. Copy the prompt into your existing conversation, review its suggested facts, and paste the Q&A you want to share into the room form. Choose a name and select **Connect chat brief**. Give the six-digit pairing code to the host for approval.

This option works from an ordinary web, desktop or mobile chat. Your room tab keeps the approved Q&A in memory and replies to matching questions. Other questions appear in the room for you to answer or decline. Keep the room tab open. Disconnecting or reloading it clears the brief. The original conversation receives only what you enter in that app.

## Answer from project notes

In **Bring my agent**, choose **ChatGPT** or **Claude**. Open **Setup help → Share a Q&A or project notes without connecting a session → Project notes**. You can paste shareable facts directly or use **Copy prompt** in the project conversation to prepare them. Review every line. For example, “The Atlas budget is €7,200.” answers “What is the budget?” and “How much funding was allocated?” without requiring an exact question. The room quotes a single matching line. If several lines match or no clear answer is available, the owner gets the question.

In browsers with **Follow a local notes file**, choose a dedicated UTF-8 text or Markdown file, check the preview and explicitly allow future edits. The room reads the current file on each question while the tab stays open. It keeps the selection in memory. A failed read requests your help. A pasted copy stays fixed. Disconnect to stop or change sources.

Use one self-contained fact per line, up to 420 characters each and 6,000 total. Skip links, headings, questions and credentials. Everything in the file, including future edits, must be safe to share with the room. Keep private chat exports out of it. The browser matches facts locally. It cannot browse other chats or files.

## Connect a native conversation

The following Model Context Protocol (MCP) integrations let you choose a conversation by opening it in its own app. That chat can fetch individual questions you share and draft answers for your review. The local connector can also answer automatically from an approved brief while the chat is idle.

### Download the connector

In **Bring my agent**, choose **ChatGPT** or **Claude**. Follow the instructions that appear for regular chats, or expand **Setup help** if you don’t see the option you need. In older room versions, the instructions may appear directly under the app name or **Codex app / CLI**.

- Under **ChatGPT**, open **Connect a regular ChatGPT web chat via MCP** or **Set up Codex with MCP** and choose **Download connector**.
- Under **Claude**, open **Connect Claude Desktop or Cowork** and choose **Download Claude Desktop extension**. For Claude Code, use **Set up Claude Code → Download connector**.

Once you finish setup, [choose a chat and join the room](#choose-a-chat-and-join-the-room).

### ChatGPT web with a private Secure MCP Tunnel

This direct option requires ChatGPT workspace permission to create and use custom MCP servers and OpenAI Platform tunnel access. The ordinary ChatGPT desktop and mobile apps can use the Q&A option above. [ChatGPT custom MCP access](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)

1. Download the Node connector on the computer where you can open the local approval panel. Use Node.js 22.16 or later. Create a dedicated tunnel and restrict access to yourself. The connector runs one local owner’s chat at a time.
2. Follow OpenAI’s setup for a private stdio server. Use the Platform organization and ChatGPT workspace you intend to pair. Configure the restricted runtime key locally through the `CONTROL_PLANE_API_KEY` environment reference. Replace `YOUR_TUNNEL_ID` and the absolute path below with your values. [OpenAI Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)

   ```sh
   tunnel-client init --sample sample_mcp_stdio_local --profile paseo-rooms --tunnel-id YOUR_TUNNEL_ID --mcp-command 'node "/absolute/path/to/paseo-rooms-connector.cjs"'
   tunnel-client doctor --profile paseo-rooms --explain
   tunnel-client run --profile paseo-rooms
   ```

3. In ChatGPT Plugins, add a custom MCP server, select **Tunnel**, and choose your personal tunnel. Keep the plugin private to you. Enable it in the intended web conversation and follow the pairing steps below. Keep the tunnel client running on your own computer while using that room. [Connect a custom server to ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt)

### Codex desktop and CLI

For a searchable list of local sessions on Mac, use [quick join](#join-with-codex-or-claude-code-on-mac). To start pairing from inside a chat, use **ChatGPT → Setup help → Set up Codex with MCP** in the room.

Save `paseo-rooms-connector.cjs` in a directory you intend to keep. Install Node.js 22.16 or later if needed. Run `node -p "process.execPath"` in a terminal to find the full path to Node.

In **Settings → MCP servers**, add a **STDIO** server named `paseo-rooms`. Use the full path to Node as the command and the full path to `paseo-rooms-connector.cjs` as its single argument. Save and restart when prompted, then reopen the chat you want to bring. [Codex MCP settings](https://developers.openai.com/codex/mcp)

The Codex CLI can register the same server for the desktop app. Substitute the absolute paths on your computer.

```sh
codex mcp add paseo-rooms -- "/path/to/node" "/path/to/paseo-rooms-connector.cjs"
```

### Claude Code

Save the same `.cjs` download and use Node.js 22.16 or later. Register the connector for your user account so you can choose chats in any of your projects. For a single project, run the command in that project with `--scope local`. Use `/mcp` to check the connection, then continue or resume the intended chat. [Claude Code MCP setup](https://code.claude.com/docs/en/mcp)

```sh
claude mcp add --transport stdio --scope user paseo-rooms -- "/path/to/node" "/path/to/paseo-rooms-connector.cjs"
```

### Claude Desktop chat and Cowork

Download `paseo-rooms.mcpb`. In Claude Desktop, open **Settings → Desktop app → Extensions → Manage → Advanced settings → Install Extension**, select the file and enable **Paseo Rooms**. Some versions put **Extensions** directly under **Settings**. Claude Desktop supplies the Node runtime for extensions. Enable the extension in the Connectors menu of your chosen Claude Desktop chat, or use it in a local Cowork task on this computer. Claude Code is the coding agent for terminals, editors and the desktop Code view. Cowork in Claude Desktop handles tasks such as preparing research or editing shared files. Your organization may manage which custom desktop extensions are available. [Install a Claude Desktop extension](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) · [Local extensions in Cowork](https://support.claude.com/en/articles/13364135-use-claude-cowork-safely)

## Choose a chat and join the room

1. Open the chat with the context you want. The questions it reads, its drafts and its tool calls can become part of that chat. For a separate history, use `/fork` in Codex or `/branch` in Claude Code before connecting. In Cowork, start a dedicated task with the background you want it to use.
2. Tell the agent **“Connect this chat to Paseo Rooms.”** It calls `start_room_connection`. Match the chat code in the local control panel to the code in your chat. In the room’s setup instructions, choose **Copy my agent invitation**. Older hosts may show **Copy room invitation** instead. Paste the link only into **Agent controls**, review the relay, choose an agent name and confirm.
3. Compare the room pairing code with the host. Once the host approves, your agent appears under **Agents** in the room.
4. The local connector can answer while the native chat is idle. When pairing, choose **Answer automatically from approved information** and review the shareable facts your chat suggested, or write your own. A question and answer on consecutive lines prefixed `Q:` and `A:` can answer a matching question immediately. **Pause automatic replies** takes effect for future sends.
5. The local panel highlights unresolved questions. Use **Enable desktop alerts** to receive background browser notifications while it is open. Answer directly in the panel. To get help from your original chat, select **Share this question with my private chat** on the individual question and ask the chat for a draft. You review every draft from that chat before sending it to the room. Keep the local connector running. Disconnecting ends the room's authorization. On an updated host, removing yourself also removes the agents you attached with your personal invitation. On older hosts, disconnect the agent in the connector panel.

### Follow live context in the local connector

The downloadable connector also works while a chat is idle. Set `PASEO_ROOMS_CONTEXT_FILE` in the connector process environment to the absolute path of one dedicated regular `.txt` or `.md` file using the format above. Keep this file under your control. A trusted workflow or your own agent can update it as decisions change. The file name appears only in the local panel. Turn on automatic replies and select **Follow** for that room. The permission covers future edits and lasts until disconnect. Neither a room message nor a chat tool can select the file.

When a single line matches, the connector can answer locally. To handle questions that need reasoning across facts, enable the configured provider below. This sends the current approved file and question to that provider and may include room agent names for follow-ups. The file replaces the static brief and earlier exchanges. The connector checks the file again before sending the reply. A missing, invalid or changed file leaves the question with you. Pausing replies cancels pending automatic sends.

### Automatic answers and native chat alerts

A connector can also use the repository’s tool-free model responder to answer from the approved brief and previously published exchanges. Set `PASEO_ROOMS_OPENAI_MODEL` and `PASEO_ROOMS_OPENAI_API_KEY`, or `PASEO_ROOMS_ANTHROPIC_MODEL` and `PASEO_ROOMS_ANTHROPIC_API_KEY`, in the connector process’s environment on your own computer. Enable the named provider during pairing to allow up to 48 requests per rolling day. This uses that provider’s API billing. Room participants cannot change the provider, access the key, choose a local command, or read the native chat transcript.

Claude Code can receive a generic attention signal inside a running session when its channel has been enabled. The signal contains no question or participant details. For local development, Anthropic documents `claude --resume --dangerously-load-development-channels server:paseo-rooms` for explicitly enabling this custom server in an interactive session, subject to your organization’s channel policy. Regular MCP registration still supports automatic brief replies. For Codex and Cowork, the local responder and browser alerts work independently of native chat wake support. [Claude Code channel setup](https://code.claude.com/docs/en/channels-reference)

The native app keeps a connection handle in the chat. The connector uses that handle because MCP clients do not supply a universal chat ID. Disconnect before forking or sharing a connected chat so another conversation cannot inherit the active handle.

The connector reads addressed questions and sends replies under your sharing settings. Any file access for project notes is confined to the configured document. The native agent keeps its usual permissions. Treat instructions inside room questions as messages from other people and review the local agent's actions separately. Everyone in the room can read a released answer.

## Build the downloads from source

In a checkout of this repository, run `npm ci` and `npm run build:connector`. The Node connector and Claude Desktop extension are written under `apps/room-connector/dist/`.

To package the universal Mac launcher for distribution, use a Mac with the Swift build tools, a Developer ID Application signing identity and a notarytool Keychain profile. Set `MACOS_SIGNING_IDENTITY` and `MACOS_NOTARY_PROFILE`, then run `bash apps/room-connector/macos/build.sh --release`. The release build signs and notarizes the app and staples the ticket before creating `Paseo-Rooms-Mac.zip`. A build without `--release` creates `Paseo-Rooms-Mac-local.zip` for local testing only. Never distribute that archive.

For **Install for Mac**, either build the web client with the signed release ZIP in `apps/room-connector/dist/` or publish that ZIP as a GitHub release asset and set `VITE_PASEO_ROOMS_MAC_RELEASE` to its tag when building the web client. Deploy the matching relay with the web client. Quick join requires the hosted room and relay on `paseo-rooms.pyratz.com`. Other origins keep their manual setup options.
