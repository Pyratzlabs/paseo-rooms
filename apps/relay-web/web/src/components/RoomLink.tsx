import type { OwnedRoomAgent } from "../../../shared/room-agents";
import { useInlineAgents } from "../inline-agent";
import { InlineSetup, PairingField } from "./InlineAgent";
import { useEffect, useRef, useState } from "react";
import type { ChatBriefAgent } from "../chat-brief-agent";
import type { SecureInvite } from "../secure-room-client";
import { configuredRelayTarget } from "../relay-origin";
import { connectorDownload } from "../connector-download";
import { ChatBriefForm, ConnectedBrief } from "./ChatBriefForm";
import stdioConnector from "../../../../room-connector/dist/paseo-rooms-connector.cjs?url";
import desktopExtension from "../../../../room-connector/dist/paseo-rooms.mcpb?url";

import {
  prepareLaunch,
  roomDestination,
  supportsLauncher,
} from "../launch-connector";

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
const connector = connectorDownload(stdioConnector);

function useCopy() {
  const [status, setStatus] = useState<"idle" | "copying" | "done" | "manual">(
    "idle",
  );
  useEffect(() => {
    if (status !== "done") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy(value: string) {
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(value);
      setStatus("done");
      return true;
    } catch {
      setStatus("manual");
      return false;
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

function TerminalSetup({
  app,
  pair,
}: {
  app: ExternalApp;
  pair: (key: string) => void;
}) {
  const [started, setStarted] = useState(false);
  const command = useCopy();
  const provider = sessions[app].name;
  const join = connector.join;
  if (!join)
    return (
      <p role="alert">
        This page can’t verify the connector. Reopen your room on the official
        Paseo Rooms site or choose another way to connect below.
      </p>
    );

  const commandField = (
    <textarea
      className="setup-command"
      aria-label="Terminal command"
      dir="ltr"
      readOnly
      spellCheck={false}
      rows={5}
      value={join}
      onFocus={(event) => event.currentTarget.select()}
    />
  );

  return (
    <section className="setup-step" aria-label={provider + " setup"}>
      {!started ? (
        <>
          <h3>Connect {provider}</h3>
          <p>
            This copies a Terminal command. It verifies your connector and
            downloads a new copy only when needed.
          </p>
          <button
            type="button"
            className="agent-primary"
            onClick={() => {
              void command.copy(join);
              setStarted(true);
            }}
          >
            Connect my agent
          </button>
          <details className="setup-preview">
            <summary>View command</summary>
            {commandField}
          </details>
          <p className="agent-context-note">
            Requires Node.js 22.16+ and{" "}
            {app === "ChatGPT" ? "the Codex CLI" : "Claude Code"} signed in on
            this computer.
            {app === "ChatGPT" &&
              " For regular ChatGPT chats, see Other ways to connect."}
          </p>
        </>
      ) : command.status === "copying" ? (
        <p role="status">Copying your Terminal command…</p>
      ) : (
        <>
          <h3>Pair {provider} with this room</h3>
          {command.status === "manual" && (
            <>
              <p role="status">Copy this command manually.</p>
              {commandField}
            </>
          )}
          <p role="status">
            {command.status === "done" && "Command copied. "}
            Paste the command in Terminal and press Return. Keep Terminal open.
          </p>
          <PairingField pair={pair} />
          <button
            type="button"
            className="agent-link setup-back"
            onClick={() => setStarted(false)}
          >
            Show command again
          </button>
        </>
      )}
    </section>
  );
}

function ManualCodex({ invite }: { invite: SecureInvite }) {
  const { status, copy } = useCopy();
  return (
    <details className="connector-install">
      <summary>Use Codex with manual review</summary>
      <p>
        Questions and drafts enter the original session. Review every reply
        before sending.
      </p>
      <ol>
        <li>
          <a href={stdioConnector} download={connector.filename}>
            Download the connector
          </a>{" "}
          and leave the file in Downloads.
        </li>
        <li>
          Run this in Terminal and keep it open.
          <div className="connector-command">
            <code>{connector.manual}</code>
            <button
              type="button"
              className="agent-secondary"
              onClick={() => void copy(connector.manual)}
            >
              {status === "done" ? "Command copied" : "Copy command"}
            </button>
          </div>
        </li>
        <li>
          Select your session in Agent controls. Paste your personal invitation
          there and request host approval.
          <div className="connector-invite">
            <AgentInvitation invite={invite} />
          </div>
        </li>
      </ol>
      <p>
        For each question, select <strong>Ask Codex</strong>, review the draft,
        then <strong>Send to room</strong>.
      </p>
    </details>
  );
}

function DirectConnection({
  app,
  invite,
}: {
  app: ExternalApp | "Codex" | "Claude Code";
  invite: SecureInvite;
}) {
  const desktop = app === "Claude";
  return (
    <details className="connector-install">
      <summary>
        {desktop
          ? "Claude Desktop or Cowork"
          : app === "ChatGPT"
            ? "Regular ChatGPT web chat"
            : app + " via MCP"}
      </summary>
      <ol>
        <li>
          {desktop ? (
            <>
              <a href={desktopExtension} download="paseo-rooms.mcpb">
                Download the Claude extension
              </a>
              . In Claude Desktop, choose Settings → Desktop app → Extensions →
              Manage → Advanced settings → Install Extension.
            </>
          ) : (
            <>
              <a href={stdioConnector} download={connector.filename}>
                Download the connector
              </a>
              . Save it in Downloads and leave it unopened. Requires Node.js
              22.16+.
            </>
          )}
        </li>
        {app === "ChatGPT" ? (
          <>
            <li>
              Create a{" "}
              <a
                href="https://developers.openai.com/api/docs/guides/secure-mcp-tunnels"
                target="_blank"
                rel="noreferrer"
              >
                private Secure MCP Tunnel
              </a>{" "}
              using this command with the full file path.
              <pre>
                <code>{`node "/absolute/path/to/${connector.filename}"`}</code>
              </pre>
            </li>
            <li>
              In ChatGPT web, choose Plugins → Add custom MCP server →{" "}
              <strong>Tunnel</strong>. Select your tunnel, keep the plugin
              private and enable it in your chat.
            </li>
          </>
        ) : desktop ? (
          <li>
            Enable Paseo Rooms in the chat’s Connectors menu or your local
            Cowork task.
          </li>
        ) : (
          <li>
            In your project, register the downloaded file with {app}.
            <pre>
              <code>
                {app === "Codex"
                  ? "codex mcp add paseo-rooms -- " + connector.command
                  : "claude mcp add --transport stdio --scope local paseo-rooms -- " +
                    connector.command}
              </code>
            </pre>
          </li>
        )}
        <li>
          Ask your chat to <strong>“Connect this chat to Paseo Rooms.”</strong>{" "}
          Check the chat code in Agent controls, then paste this invitation
          there.
        </li>
      </ol>
      <AgentInvitation invite={invite} />
      <p className="agent-context-note">
        Compare the pairing code with the host. Questions you share with your
        chat enter its history.
      </p>
    </details>
  );
}

type SetupProps = {
  roomName: string;
  online: boolean;
  invite: SecureInvite;
  expanded: boolean;
  participantName: string;
  briefAgent: ChatBriefAgent;
  owned: OwnedRoomAgent[];
  back: () => void;
};

export function RoomLink({
  roomName,
  online,
  invite,
  expanded,
  participantName,
  briefAgent,
  owned,
  back,
}: SetupProps) {
  const { agents, pair, forget } = useInlineAgents();
  const [setupId, setSetupId] = useState<string | undefined>(
    () =>
      agents.find(
        ({ state }) =>
          !state ||
          state.status === "idle" ||
          state.status === "connecting" ||
          state.status === "pending",
      )?.id,
  );
  const setup = agents.find((agent) => agent.id === setupId);
  const [selected, setSelected] = useState<App | null>(null);
  const [stage, setStage] = useState<"opening" | "sent" | "error" | null>(null);
  const [before, setBefore] = useState<string[]>([]);
  const current = useRef(0);
  const relay = invite.relayOrigin ?? configuredRelayTarget();
  const trusted = !!invite.ownerKey && supportsLauncher(location.origin, relay);
  const mac =
    trusted &&
    /Macintosh/.test(navigator.userAgent) &&
    navigator.maxTouchPoints < 2;
  const mobile =
    /Android|iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints >= 2);
  const added = selected && owned.find((agent) => !before.includes(agent.id));
  const pending = added && added.status === "pending";
  function pairSession(key: string, app: ExternalApp) {
    const join = roomDestination(
      invite,
      relay,
      roomName,
      participantName,
      sessions[app].provider,
    );
    setSetupId(pair(key, join));
  }
  function resetSetup() {
    setSetupId(undefined);
    setSelected(null);
    setStage(null);
  }
  function launch(app: ExternalApp) {
    return prepareLaunch(
      invite,
      relay,
      roomName,
      participantName,
      sessions[app].provider,
    );
  }
  function selectApp(app: App, installed = false) {
    const id = ++current.current;
    setSelected(app);
    setBefore(owned.map((agent) => agent.id));
    setStage(null);
    if (!mac || !online || app === "Paseo" || !installed) return;
    setStage("opening");
    try {
      const { url, ready } = launch(app);
      void ready.then(
        () => {
          if (current.current === id) setStage("sent");
        },
        () => {
          if (current.current === id) setStage("error");
        },
      );
      window.location.assign(url);
    } catch {
      ++current.current;
      setStage("error");
    }
  }
  if (briefAgent.state.status !== "idle")
    return (
      <section className="agent-help" aria-label="My connected agent">
        <ConnectedBrief agent={briefAgent} />
      </section>
    );

  const external = selected && selected !== "Paseo" ? selected : null;
  return (
    <details className="agent-help" open={expanded}>
      <summary>Bring my agent</summary>
      {!online && (
        <p role="status">Reconnecting to the room. Keep this tab open.</p>
      )}
      <div hidden={!online}>
        {setup ? (
          <InlineSetup
            key={setup.id}
            agent={setup}
            back={back}
            reset={() => {
              if (setup.state?.status !== "approved") forget(setup.id);
              resetSetup();
            }}
          />
        ) : added ? (
          <div className="setup-step" role="status">
            <h3>
              <bdi>{added.name}</bdi>
              {pending ? " needs host approval" : " joined the room"}
            </h3>
            <p>
              {pending
                ? "The host can approve above the chat or in Paseo under Share session. If they need a code, share the pairing code from Agent controls or Paseo privately."
                : "Type @ in chat to ask your agent a question. You can pause it in the sidebar."}
            </p>
            <div className="setup-actions">
              <button className="agent-primary" type="button" onClick={back}>
                Go to chat
              </button>
              <button className="agent-link" type="button" onClick={resetSetup}>
                Add another agent
              </button>
            </div>
          </div>
        ) : (
          <>
            {!selected && <p>Where is your session?</p>}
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
                  disabled={stage === "opening"}
                  onClick={() => {
                    if (selected !== app) selectApp(app);
                  }}
                >
                  {app}
                </button>
              ))}
            </div>
            {selected === "Paseo" && (
              <section className="setup-step">
                <h3>Open the session in Paseo</h3>
                <p>
                  In Command Center, choose{" "}
                  <strong>Bring this session to a room</strong>. Paste your
                  invitation there, enter your name and select{" "}
                  <strong>Join room</strong>.
                </p>
                <AgentInvitation invite={invite} />
              </section>
            )}
            {external && (
              <div key={external}>
                {mobile ? (
                  <p>
                    Open this room on the computer with your{" "}
                    {sessions[external].name} session.
                  </p>
                ) : !trusted ? (
                  <p>
                    {invite.ownerKey
                      ? "Quick join isn’t available on this relay. Choose a connection method below."
                      : "Ask your host to update Paseo Rooms to enable the session picker."}
                  </p>
                ) : (
                  <TerminalSetup
                    app={external}
                    pair={(key) => pairSession(key, external)}
                  />
                )}
                {!mobile && (
                  <details className="connector-install" open={!trusted}>
                    <summary>Other ways to connect</summary>
                    {mac && (
                      <div className="setup-step">
                        <h3>Use the separate Mac app</h3>
                        <div className="setup-actions">
                          <button
                            type="button"
                            className="agent-link"
                            disabled={stage === "opening"}
                            onClick={() => selectApp(external, true)}
                          >
                            Open Agent controls
                          </button>
                          {macDownload && (
                            <a
                              className="agent-link"
                              href={macDownload}
                              download="Paseo-Rooms-Mac.zip"
                            >
                              Install for Mac
                            </a>
                          )}
                        </div>
                        {stage === "error" && (
                          <p role="alert">
                            Couldn’t open the app. Connect here instead.
                          </p>
                        )}
                        {stage === "sent" && (
                          <p role="status">Choose a session in the Mac app.</p>
                        )}
                      </div>
                    )}
                    <DirectConnection app={external} invite={invite} />
                    {external === "ChatGPT" && invite.ownerKey && (
                      <ManualCodex invite={invite} />
                    )}
                    <DirectConnection
                      app={sessions[external].name}
                      invite={invite}
                    />
                    <details className="connector-install">
                      <summary>
                        Share notes without connecting a session
                      </summary>
                      <ChatBriefForm
                        app={external}
                        invite={invite}
                        participantName={participantName}
                        agent={briefAgent}
                      />
                    </details>
                  </details>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </details>
  );
}
