import { useState } from "react";
import type { ChatBriefAgent } from "../chat-brief-agent";
import type { SecureInvite } from "../secure-room-client";
import { configuredRelayTarget } from "../relay-origin";
import { ChatBriefForm, ConnectedBrief } from "./ChatBriefForm";
import stdioConnector from "../../../../room-connector/dist/paseo-rooms-connector.cjs?url";
import desktopExtension from "../../../../room-connector/dist/paseo-rooms.mcpb?url";

const apps = [
  "Paseo",
  "ChatGPT",
  "Claude",
  "Codex app / CLI",
  "Claude Code",
] as const;
type App = (typeof apps)[number];

function AgentInvitation({ invite }: { invite: SecureInvite }) {
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");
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
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(link());
            setCopy("done");
          } catch {
            setCopy("manual");
          }
        }}
      >
        {copy === "done"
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
      {copy === "manual" && (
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

function DirectConnection({
  app,
  invite,
}: {
  app: Exclude<App, "Paseo">;
  invite: SecureInvite;
}) {
  return (
    <details className="connector-install">
      <summary>
        {app === "ChatGPT"
          ? "Connect this ChatGPT conversation directly"
          : app === "Claude"
            ? "Connect Claude Desktop directly"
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
      ) : app === "Codex app / CLI" ? (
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
  invite,
  expanded,
  participantName,
  briefAgent,
}: {
  invite: SecureInvite;
  expanded: boolean;
  participantName: string;
  briefAgent: ChatBriefAgent;
}) {
  const [selected, setSelected] = useState<App>("Paseo");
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
            onClick={() => setSelected(app)}
          >
            {app}
          </button>
        ))}
      </div>
      {selected === "Paseo" ? (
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
        <>
          {(selected === "ChatGPT" || selected === "Claude") && (
            <ChatBriefForm
              key={"brief-" + selected}
              app={selected}
              invite={invite}
              participantName={participantName}
              agent={briefAgent}
            />
          )}
          <DirectConnection key={selected} app={selected} invite={invite} />
        </>
      )}
    </details>
  );
}
