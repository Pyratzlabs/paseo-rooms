import { useEffect, useRef, useState } from "react";
import type { ChatBriefAgent } from "../chat-brief-agent";
import type { SecureInvite } from "../secure-room-client";
import { configuredRelayTarget } from "../relay-origin";
import { ChatBriefForm, ConnectedBrief } from "./ChatBriefForm";
import stdioConnector from "../../../../room-connector/dist/paseo-rooms-connector.cjs?url";
import desktopExtension from "../../../../room-connector/dist/paseo-rooms.mcpb?url";

import { prepareLaunch, supportsLauncher } from "../launch-connector";

const apps = ["Paseo", "ChatGPT", "Claude"] as const;
type App = (typeof apps)[number];
type ExternalApp = Exclude<App, "Paseo">;
const sessions = {
  ChatGPT: { provider: "codex", name: "Codex" },
  Claude: { provider: "claude", name: "Claude Code" },
} as const;

const bundled = import.meta.glob<string>(
  "../../../../room-connector/dist/Paseo-Rooms-Mac.zip",
  { eager: true, query: "?url", import: "default" },
);
const release = import.meta.env.VITE_PASEO_ROOMS_MAC_RELEASE;
const macDownload =
  Object.values(bundled)[0] ||
  (release && /^[a-zA-Z0-9._-]+$/.test(release)
    ? "https://github.com/Pyratzlabs/paseo-rooms/releases/download/" +
      release +
      "/Paseo-Rooms-Mac.zip"
    : null);
const codexCommand = "node ~/Downloads/paseo-rooms-connector.cjs --codex";

function useCopy() {
  const [status, setStatus] = useState<"idle" | "done" | "manual">("idle");
  useEffect(() => {
    if (status !== "done") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setStatus("done");
    } catch {
      setStatus("manual");
    }
  }
  return { status, copy };
}

function AgentInvitation({ invite }: { invite: SecureInvite }) {
  const { status, copy } = useCopy();
  // Restore the fragment only in response to a deliberate user action.
  function link() {
    const url = new URL(location.href);
    url.hash = new URLSearchParams({
      v: "2",
      i: invite.ownerKey ?? invite.inviteSecret,
      ...(invite.ownerKey ? { owner: invite.ownerKey } : {}),
      hp: invite.hostPublicKey,
      relay: invite.relayOrigin ?? configuredRelayTarget(),
    }).toString();
    return url.href;
  }
  return (
    <>
      <button
        className="agent-secondary"
        type="button"
        onClick={() => void copy(link())}
      >
        {status === "done"
          ? "Invitation copied"
          : invite.ownerKey
            ? "Copy my agent invitation"
            : "Copy room invitation"}
      </button>
      {!invite.ownerKey && (
        <p className="agent-context-note">
          This older host uses the shared room invitation. Disconnect your agent
          in its app when you leave.
        </p>
      )}
      {status === "manual" && (
        <input
          readOnly
          aria-label={
            invite.ownerKey ? "Personal agent invitation" : "Room invitation"
          }
          value={link()}
          onFocus={(e) => e.target.select()}
        />
      )}
    </>
  );
}

function LiveCodex({ invite }: { invite: SecureInvite }) {
  const { status, copy } = useCopy();
  if (!invite.ownerKey)
    return (
      <p className="agent-context-note">
        The live Codex session picker needs a personal agent invitation. Ask the
        host to update Paseo Rooms or use the MCP setup below.
      </p>
    );
  return (
    <section className="live-codex">
      <h3>Connect a live Codex session</h3>
      <p className="agent-context-note">
        Choose a local session from the Codex CLI or the Codex section of the
        ChatGPT desktop app. Regular ChatGPT chats won’t appear in this list.
      </p>
      <ol>
        <li>
          <a
            className="agent-link"
            href={stdioConnector}
            download="paseo-rooms-connector.cjs"
          >
            Download connector
          </a>{" "}
          on the computer with your session. Run this in Terminal and leave it
          open.
          <div className="connector-command">
            <code dir="ltr">{codexCommand}</code>
            <button
              type="button"
              className="agent-secondary"
              onClick={() => void copy(codexCommand)}
            >
              {status === "done" ? "Command copied" : "Copy command"}
            </button>
          </div>
          {status === "manual" && (
            <p role="status">Select and copy the command above manually.</p>
          )}
          <small className="agent-context-note">
            Requires Node.js 22.16+ and a signed-in Codex CLI. Change the
            Downloads path if you saved the file elsewhere.
          </small>
        </li>
        <li>
          Choose your session in the new <strong>Agent controls</strong> tab.
          Come back here to copy your private link. Paste it into{" "}
          <strong>Personal agent invitation</strong> in Agent controls.
          <div className="connector-invite">
            <AgentInvitation key={invite.ownerKey} invite={invite} />
          </div>
        </li>
        <li>
          Choose the names people will see, then select{" "}
          <strong>Request host approval</strong>. Compare your code with the
          host before they approve.
        </li>
        <li>
          After approval, type <strong>@</strong> in the room to ask your agent
          a question. In the local panel, select <strong>Ask Codex</strong>,
          review the draft, then choose <strong>Send to room</strong>.
        </li>
      </ol>
      <p className="agent-context-note">
        Questions you forward and drafts become part of the original session.
        Wait for Codex to finish before using that session elsewhere.
      </p>
    </section>
  );
}

function DirectConnection({
  app,
  invite,
  expanded = false,
}: {
  app: ExternalApp | "Codex" | "Claude Code";
  invite: SecureInvite;
  expanded?: boolean;
}) {
  return (
    <details className="connector-install" open={expanded}>
      <summary>
        {app === "ChatGPT"
          ? "Connect a regular ChatGPT web chat via MCP"
          : app === "Claude"
            ? "Connect Claude Desktop or Cowork"
            : app === "Codex"
              ? "Set up Codex with MCP"
              : "Set up " + app}
      </summary>
      {app === "ChatGPT" ? (
        <>
          <p>
            On ChatGPT web, use a workspace with permission to add custom MCP
            servers. Run a private Secure MCP Tunnel on your own computer, with
            this connector as its stdio command.
          </p>
          <pre>
            <code>{'node "/absolute/path/to/paseo-rooms-connector.cjs"'}</code>
          </pre>
          <p>
            In ChatGPT Plugins, add a custom MCP server, choose{" "}
            <strong>Tunnel</strong>, select your personal tunnel and keep the
            plugin private to you. Enable it in the conversation you want to
            bring.{" "}
            <a
              href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels"
              target="_blank"
              rel="noreferrer"
            >
              OpenAI tunnel setup
            </a>
          </p>
        </>
      ) : app === "Claude" ? (
        <p>
          In Claude Desktop, open{" "}
          <strong>
            Settings → Desktop app → Extensions → Manage → Advanced settings →
            Install Extension
          </strong>{" "}
          and select the downloaded extension. Enable Paseo Rooms in the
          intended chat’s Connectors menu, or in your local Cowork task.
        </p>
      ) : app === "Codex" ? (
        <>
          <p>
            In Codex, open <strong>Settings → MCP servers</strong> and add a
            STDIO server with your Node executable and the downloaded file as
            its argument. You can also register it from the CLI.
          </p>
          <pre>
            <code>
              {
                'codex mcp add paseo-rooms -- node "/absolute/path/to/paseo-rooms-connector.cjs"'
              }
            </code>
          </pre>
        </>
      ) : (
        <>
          <p>
            Register the connector in the project containing your Claude Code
            chat.
          </p>
          <pre>
            <code>
              {
                'claude mcp add --transport stdio --scope local paseo-rooms -- node "/absolute/path/to/paseo-rooms-connector.cjs"'
              }
            </code>
          </pre>
        </>
      )}
      {app !== "Claude" && (
        <small>
          Requires Node.js 22.16 or newer on the connector computer.
        </small>
      )}
      <p>
        <a
          className="agent-link"
          href={app === "Claude" ? desktopExtension : stdioConnector}
          download={
            app === "Claude" ? "paseo-rooms.mcpb" : "paseo-rooms-connector.cjs"
          }
        >
          {app === "Claude"
            ? "Download Claude Desktop extension"
            : "Download connector"}
        </a>
      </p>
      <p>
        Ask your chat to <strong>“Connect this chat to Paseo Rooms.”</strong>{" "}
        Match the chat code with the one in the local panel, then paste the
        copied invitation into that panel. Compare its room pairing code with
        the host.
      </p>
      <p className="agent-context-note">
        For automatic replies, approve a brief or set{" "}
        <code>PASEO_ROOMS_CONTEXT_FILE</code> to a dedicated .txt or .md file in
        the connector environment and choose Follow in local controls. Questions
        you share with your private chat become part of its history.
      </p>
      <AgentInvitation
        key={invite.ownerKey ?? invite.inviteSecret}
        invite={invite}
      />
    </details>
  );
}

export function RoomLink({
  roomName,
  online,
  invite,
  expanded,
  participantName,
  briefAgent,
}: {
  roomName: string;
  online: boolean;
  invite: SecureInvite;
  expanded: boolean;
  participantName: string;
  briefAgent: ChatBriefAgent;
}) {
  const [selected, setSelected] = useState<App | null>(null);
  const [stage, setStage] = useState<"opening" | "sent" | "error" | null>(null);
  const current = useRef(0);
  const relay = invite.relayOrigin ?? configuredRelayTarget();
  const canLaunch =
    !!invite.ownerKey &&
    /Macintosh/.test(navigator.userAgent) &&
    navigator.maxTouchPoints < 2 &&
    supportsLauncher(location.origin, relay);
  const quick = canLaunch && (Boolean(macDownload) || stage !== null);
  function selectApp(app: App, installed = false) {
    const id = ++current.current;
    setSelected(app);
    setStage(null);
    if (!canLaunch || !online || app === "Paseo") return;
    if (!macDownload && !installed) return;
    setStage("opening");
    try {
      const { url, ready } = prepareLaunch(
        invite,
        relay,
        roomName,
        participantName,
        sessions[app].provider,
      );
      void ready.then(
        () => {
          if (current.current === id) setStage("sent");
        },
        () => {
          if (current.current === id) setStage("error");
        },
      );
      // Keep navigation inside the click gesture so Safari can open the installed app.
      window.location.assign(url);
    } catch {
      ++current.current;
      setStage("error");
    }
  }
  const connected = briefAgent.state.status !== "idle";
  if (connected)
    return (
      <section className="agent-help" aria-label="My connected agent">
        <ConnectedBrief agent={briefAgent} />
      </section>
    );
  return (
    <details className="agent-help" open={expanded}>
      <summary>Bring my agent</summary>
      <div
        className="agent-apps"
        role="group"
        aria-label="Choose your agent app"
      >
        {apps.map((app) => (
          <button
            type="button"
            key={app}
            aria-pressed={selected === app}
            disabled={!online || (stage === "opening" && selected === app)}
            onClick={() => selectApp(app)}
          >
            {app}
          </button>
        ))}
      </div>
      {canLaunch &&
        !macDownload &&
        online &&
        selected &&
        selected !== "Paseo" && (
          <div className="connector-intro">
            <p>Already have the Mac connector for {sessions[selected].name}?</p>
            <button
              type="button"
              className="agent-link"
              disabled={stage === "opening"}
              onClick={() => selectApp(selected, true)}
            >
              Open Agent controls
            </button>
          </div>
        )}
      {quick && selected !== "Paseo" && (
        <div className="native-launch">
          {selected && online && (
            <p role="status">
              {stage === "error" ? (
                "Couldn’t open the session picker. Select " +
                (macDownload ? selected : "Open Agent controls") +
                " to try again."
              ) : stage === "opening" ? (
                "Opening Agent controls…"
              ) : (
                <>
                  In Agent controls, find your {sessions[selected].name} session
                  and click <strong>Join room</strong>. The host approves your
                  agent once.
                </>
              )}
            </p>
          )}
          {macDownload && (
            <div className="connector-intro">
              <p>First time using ChatGPT or Claude here?</p>
              <a
                className="agent-link"
                href={macDownload}
                download="Paseo-Rooms-Mac.zip"
              >
                Install for Mac
              </a>
            </div>
          )}
        </div>
      )}
      {!online && <p role="status">Reconnect to the room to bring an agent.</p>}
      {selected === null ? null : selected === "Paseo" ? (
        <>
          <p>
            Copy the invitation. In Paseo, open{" "}
            <strong>Command Center → Bring my agent</strong> and choose your
            session.
          </p>
          <AgentInvitation
            key={invite.ownerKey ?? invite.inviteSecret}
            invite={invite}
          />
        </>
      ) : (
        <div key={selected}>
          {!quick && (
            <DirectConnection app={selected} invite={invite} expanded />
          )}
          <details className="connector-install">
            <summary>Setup help</summary>
            {quick && (
              <p className="agent-context-note">
                {macDownload
                  ? "Unzip the download, move Paseo Rooms to Applications and open it once. Then select " +
                    selected +
                    " again."
                  : "If the Mac connector didn’t open, use the setup below."}{" "}
                The picker uses local {sessions[selected].name} sessions. It
                requires macOS 13+, Node.js 22.16+ and a signed-in{" "}
                {selected === "ChatGPT" ? "Codex CLI" : "Claude Code"}.
              </p>
            )}
            {quick && <DirectConnection app={selected} invite={invite} />}
            {selected === "ChatGPT" && (
              <details className="connector-install">
                <summary>Manual Codex setup</summary>
                <LiveCodex invite={invite} />
              </details>
            )}
            <DirectConnection app={sessions[selected].name} invite={invite} />
            <details className="connector-install" key={"brief-" + selected}>
              <summary>
                Share a Q&amp;A or project notes without connecting a session
              </summary>
              <ChatBriefForm
                app={selected}
                invite={invite}
                participantName={participantName}
                agent={briefAgent}
              />
            </details>
          </details>
        </div>
      )}
    </details>
  );
}
