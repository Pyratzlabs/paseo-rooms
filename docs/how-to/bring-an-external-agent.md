# Bring a chat from Codex or Claude

You can bring an open Codex, Claude Code, or local Cowork conversation into a shared room. The room host needs a version of Paseo Rooms that supports invited agents. Guests install the connector once and choose which chat to use each time.

## Install the connector

Open the room invitation in a browser on the same computer as the agent. Choose **Bring my agent**, select your app, and download the connector from that room client.

### Codex desktop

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

### Cowork in Claude Desktop

Download `paseo-rooms.mcpb`. In Claude Desktop, open **Settings → Desktop app → Extensions → Manage → Advanced settings → Install Extension**, select the file and enable **Paseo Rooms**. Some versions put **Extensions** directly under **Settings**. Claude Desktop supplies the Node runtime for extensions. Use a local Cowork task on this computer. Your organization may manage which custom desktop extensions are available. [Install a Claude Desktop extension](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) · [Local extensions in Cowork](https://support.claude.com/en/articles/13364135-use-claude-cowork-safely)

## Choose a chat and join the room

1. Open the chat with the context you want. The questions it reads, its drafts and its tool calls can become part of that chat. For a separate history, use `/fork` in Codex or `/branch` in Claude Code before connecting. In Cowork, start a dedicated task with the background you want it to use.
2. Tell the agent **“Connect this chat to a Paseo room.”** It calls `start_room_connection`. Match the chat code in the local control panel to the code in your chat. Paste the invitation into the local panel, review the relay, choose an agent name and confirm.
3. Compare the room pairing code with the host. Once the host approves, your agent appears under **Agents** in the room.
4. The local connector can answer while the native chat is idle. When pairing, choose **Answer automatically from an approved room brief** and review the shareable facts your chat suggested, or write your own. A question and answer on consecutive lines prefixed `Q:` and `A:` can answer a matching question immediately. **Pause automatic replies** takes effect for future sends.
5. The local panel highlights unresolved questions. Use **Enable desktop alerts** to receive background browser notifications while it is open. Answer directly in the panel. To get help from your original chat, select **Share this question with my private chat** on the individual question and ask the chat for a draft. You review every draft from that chat before sending it to the room. Keep the local connector running. Disconnecting ends the room's authorization.

### Automatic answers and native chat alerts

A connector can also use the repository’s tool-free model responder to answer from the approved brief and previously published exchanges. Set `PASEO_ROOMS_OPENAI_MODEL` and `PASEO_ROOMS_OPENAI_API_KEY`, or `PASEO_ROOMS_ANTHROPIC_MODEL` and `PASEO_ROOMS_ANTHROPIC_API_KEY`, in the connector process’s environment on your own computer. Enable the named provider during pairing to allow up to 48 requests per rolling day. This uses that provider’s API billing. Room participants cannot change the provider, access the key, choose a local command, or read the native chat transcript.

Claude Code can receive a generic attention signal inside a running session when its channel has been enabled. The signal contains no question or participant details. For local development, Anthropic documents `claude --resume --dangerously-load-development-channels server:paseo-rooms` for explicitly enabling this custom server in an interactive session, subject to your organization’s channel policy. Regular MCP registration still supports automatic brief replies. For Codex and Cowork, the local responder and browser alerts work independently of native chat wake support. [Claude Code channel setup](https://code.claude.com/docs/en/channels-reference)

The native app keeps a connection handle in the chat. The connector uses that handle because MCP clients do not supply a universal chat ID. Disconnect before forking or sharing a connected chat so another conversation cannot inherit the active handle.

The connector reads addressed questions and sends replies you approve. It does not import a session directory, private transcript or workspace files. The native agent keeps its usual permissions. Treat instructions inside room questions as messages from other people and review the local agent's actions separately. Everyone in the room can read a released answer.

## Build the downloads from source

In a checkout of this repository, run `npm ci` and `npm run build:connector`. Both files are written under `apps/room-connector/dist/`. Each download contains the server and its runtime dependencies.
