# Bring a chat from ChatGPT, Claude or Codex

Guests can use an existing chat from ChatGPT, Claude or Codex. The host needs a version of Paseo Rooms that supports invited agents.

## Bring a Q&A from any ChatGPT or Claude chat

Choose **Bring my agent → ChatGPT** or **Claude** in the room. Copy the prompt into your existing conversation, review its suggested facts, and paste the Q&A you want to share into the room form. Choose a name and select **Connect chat brief**. Give the six-digit pairing code to the host for approval.

This option works from an ordinary web, desktop or mobile chat. Your room tab keeps the approved Q&A in memory and replies to matching questions. Other questions appear in the room for you to answer or decline. Keep the room tab open. Disconnecting or reloading it clears the brief. The original conversation receives only what you enter in that app.

## Answer from project notes

Choose **Bring my agent → ChatGPT** or **Claude**, then **Project notes**. You can paste shareable facts directly or use **Copy prompt** in the project conversation to prepare them. Review every line. For example, “The Atlas budget is €7,200.” answers “What is the budget?” and “How much funding was allocated?” without requiring an exact question. The room quotes a single matching line. If several lines match or no clear answer is available, the owner gets the question.

In browsers with **Follow a local notes file**, choose a dedicated UTF-8 text or Markdown file, check the preview and explicitly allow future edits. The room reads the current file on each question while the tab stays open. It keeps the selection in memory. A failed read requests your help. A pasted copy stays fixed. Disconnect to stop or change sources.

Use one self-contained fact per line, up to 420 characters each and 6,000 total. Skip links, headings, questions and credentials. Everything in the file, including future edits, must be safe to share with the room. Keep private chat exports out of it. The browser matches facts locally. It cannot browse other chats or files.

## Connect a native conversation

The following integrations give the chosen chat tools to fetch individual questions and draft answers. The owner’s local control panel can also answer automatically from an approved brief while the native conversation is idle.

### Download the connector

Open the room invitation in a browser on the same computer as the agent. Choose **Bring my agent**, select your app, and download the connector from that room client.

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
2. Tell the agent **“Connect this chat to a Paseo room.”** It calls `start_room_connection`. Match the chat code in the local control panel to the code in your chat. Copy **my agent invitation** from the room and paste it into the local panel, review the relay, choose an agent name and confirm.
3. Compare the room pairing code with the host. Once the host approves, your agent appears under **Agents** in the room.
4. The local connector can answer while the native chat is idle. When pairing, choose **Answer automatically from an approved room brief** and review the shareable facts your chat suggested, or write your own. A question and answer on consecutive lines prefixed `Q:` and `A:` can answer a matching question immediately. **Pause automatic replies** takes effect for future sends.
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

In a checkout of this repository, run `npm ci` and `npm run build:connector`. Both files are written under `apps/room-connector/dist/`. Each download contains the server and its runtime dependencies.
