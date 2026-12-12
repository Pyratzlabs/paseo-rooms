import type { OwnedRoomAgent } from "../../../shared/room-agents";
import { HANDOFF_TTL } from "../../../src/relay/connector-handoff";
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

type Launch = ReturnType<typeof prepareLaunch>;

function TerminalSetup({
  app,
  launch,
}: {
  app: ExternalApp;
  launch: () => Launch;
}) {
  const [step, setStep] = useState<"download" | "command" | "code" | "picker">(
    "download",
  );
  const [pass, setPass] = useState<
    { key: string; expires: number } | "loading" | "failed" | "expired"
  >();
  const attempt = useRef(0);
  const command = useCopy();
  const code = useCopy();
  const provider = sessions[app].name;
  // Use a distinct filename so Safari doesn't run a previous MCP-only download.
  const start = "node ~/Downloads/paseo-rooms-join.cjs --join";
  useEffect(() => {
    if (typeof pass !== "object") return;
    const timeout = window.setTimeout(
      () => setPass("expired"),
      Math.max(0, pass.expires - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [pass]);

  async function prepareCode() {
    const id = ++attempt.current;
    setStep("code");
    setPass("loading");
    try {
      const expires = Date.now() + HANDOFF_TTL;
      const { key, ready } = launch();
      await ready;
      if (id === attempt.current) setPass({ key, expires });
    } catch {
      if (id === attempt.current) setPass("failed");
    }
  }

  return (
    <section className="setup-step" aria-label={provider + " setup"}>
      {step === "download" ? (
        <>
          <small>1 of 3</small>
          <h3>Get the connector for {provider}</h3>
          <p>
            Save <strong>paseo-rooms-join.cjs</strong> in Downloads. Leave it
            unopened.
            {app === "ChatGPT" &&
              " For regular ChatGPT chats, see Other ways to connect."}
          </p>
          <div className="setup-actions">
            <a
              className="agent-primary"
              href={stdioConnector}
              download="paseo-rooms-join.cjs"
              onClick={() => setStep("command")}
            >
              Download connector
            </a>
            <button
              type="button"
              className="agent-link"
              onClick={() => setStep("command")}
            >
              I have the file
            </button>
          </div>
          <p className="agent-context-note">
            Requires Node.js 22.16+ and{" "}
            {app === "ChatGPT" ? "the Codex CLI" : "Claude Code"} signed in on
            this computer.
          </p>
        </>
      ) : step === "picker" ? (
        <>
          <h3>Choose your {provider} session</h3>
          <p role="status">
            Paste the code at the connector prompt in Terminal and press Return.
            In Agent controls, choose a session and select{" "}
            <strong>Join room</strong>.
          </p>
          <button
            type="button"
            className="agent-link"
            onClick={() => void prepareCode()}
          >
            Get a new code
          </button>
        </>
      ) : (
        <>
          <small>{step === "command" ? "2 of 3" : "3 of 3"}</small>
          <h3>
            {step === "command" ? "Start the connector" : "Pair with this room"}
          </h3>
          {step === "command" ? (
            <>
              <p>
                Paste this command in Terminal and press Return. Keep Terminal
                open.
              </p>
              <code dir="ltr">{start}</code>
              <button
                type="button"
                className="agent-primary"
                onClick={async () => {
                  if (await command.copy(start)) void prepareCode();
                }}
              >
                Copy command
              </button>
              {command.status === "manual" && (
                <p role="status">
                  Select the command above and copy it manually.
                </p>
              )}
              <button
                type="button"
                className="agent-link"
                onClick={() => void prepareCode()}
              >
                Terminal is asking for a code
              </button>
            </>
          ) : (
            <>
              <p>
                {command.status === "done" &&
                  "Command copied. Paste it in Terminal and press Return. "}
                When Terminal asks for a code, paste it there and press Return.
              </p>
              {typeof pass === "object" ? (
                <>
                  <button
                    type="button"
                    className="agent-primary"
                    onClick={async () => {
                      if (Date.now() >= pass.expires) {
                        setPass("expired");
                        return;
                      }
                      if (await code.copy(pass.key)) setStep("picker");
                    }}
                  >
                    Copy one-time code
                  </button>
                  {code.status === "manual" && (
                    <>
                      <input
                        readOnly
                        aria-label="Private one-time code"
                        value={pass.key}
                        onFocus={(e) => e.target.select()}
                      />
                      <p role="status">
                        Copy this code manually. After pairing, choose your
                        session in Agent controls and select{" "}
                        <strong>Join room</strong>.
                      </p>
                    </>
                  )}
                  <p className="agent-context-note">
                    Keep this code private. It expires in 90 seconds.
                  </p>
                </>
              ) : pass === "loading" ? (
                <p role="status">Preparing your code…</p>
              ) : (
                <>
                  <p role="status">
                    {pass === "expired"
                      ? "Your code expired."
                      : "Couldn’t create a code. Check your connection."}
                  </p>
                  <button
                    type="button"
                    className="agent-primary"
                    onClick={() => void prepareCode()}
                  >
                    Get a new code
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
      {step !== "download" && (
        <button
          type="button"
          className="agent-link setup-back"
          onClick={() => {
            ++attempt.current;
            setPass(undefined);
            setStep(step === "command" ? "download" : "command");
          }}
        >
          {step === "command" ? "Back to download" : "Show command again"}
        </button>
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
          <a href={stdioConnector} download="paseo-rooms-connector.cjs">
            Download the connector
          </a>{" "}
          and leave the file in Downloads.
        </li>
        <li>
          Run this in Terminal and keep it open.
          <div className="connector-command">
            <code>{codexCommand}</code>
            <button
              type="button"
              className="agent-secondary"
              onClick={() => void copy(codexCommand)}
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
              <a href={stdioConnector} download="paseo-rooms-connector.cjs">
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
                <code>
                  {'node "/absolute/path/to/paseo-rooms-connector.cjs"'}
                </code>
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
                  ? "codex mcp add paseo-rooms -- node ~/Downloads/paseo-rooms-connector.cjs"
                  : "claude mcp add --transport stdio --scope local paseo-rooms -- node ~/Downloads/paseo-rooms-connector.cjs"}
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

const launcherPreference = "paseo-rooms:mac-launcher";
function hasLauncher() {
  try {
    return localStorage.getItem(launcherPreference) === "ready";
  } catch {
    return false;
  }
}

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
  const [selected, setSelected] = useState<App | null>(null);
  const [stage, setStage] = useState<
    "opening" | "sent" | "error" | "setup" | null
  >(null);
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
  useEffect(() => {
    // Remember only a successful native setup, never a room, session or key.
    if (added && stage === "sent") {
      try {
        localStorage.setItem(launcherPreference, "ready");
      } catch {
        /* Private browser */
      }
    }
  }, [added, stage]);
  function launch(app: ExternalApp) {
    return prepareLaunch(
      invite,
      relay,
      roomName,
      participantName,
      sessions[app].provider,
    );
  }
  function selectApp(app: App, installed = hasLauncher()) {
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
        {added ? (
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
              <button
                className="agent-link"
                type="button"
                onClick={() => {
                  setSelected(null);
                  setStage(null);
                }}
              >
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
                  <>
                    {mac && (stage === "opening" || stage === "sent") ? (
                      <div className="setup-step">
                        <h3>{sessions[external].name} on this Mac</h3>
                        <p role="status">
                          {stage === "opening" ? (
                            "Opening Agent controls…"
                          ) : (
                            <>
                              In Agent controls, choose a session and click{" "}
                              <strong>Join room</strong>.
                            </>
                          )}
                        </p>
                        {stage === "sent" && (
                          <button
                            className="agent-link"
                            type="button"
                            onClick={() => setStage("setup")}
                          >
                            Didn’t open? Show setup
                          </button>
                        )}
                      </div>
                    ) : (
                      <>
                        {stage === "error" && (
                          <p role="alert">
                            Couldn’t open Agent controls. Try again or use the
                            setup below.
                          </p>
                        )}
                        {mac && macDownload && (
                          <div className="setup-step">
                            <h3>{sessions[external].name} on this Mac</h3>
                            <p>
                              Choose your session in Agent controls, then click{" "}
                              <strong>Join room</strong>.
                            </p>
                            <div className="setup-actions">
                              <button
                                type="button"
                                className="agent-primary"
                                onClick={() => selectApp(external, true)}
                              >
                                Open Agent controls
                              </button>
                              {macDownload && (
                                <a
                                  href={macDownload}
                                  className="agent-link"
                                  download="Paseo-Rooms-Mac.zip"
                                  onClick={() => setStage("setup")}
                                >
                                  Install for Mac
                                </a>
                              )}
                            </div>
                            {macDownload && stage === "setup" && (
                              <p>
                                Unzip the download, move Paseo Rooms to
                                Applications and open it once. Then open Agent
                                controls above.
                              </p>
                            )}
                          </div>
                        )}
                        {mac && macDownload ? (
                          <details className="connector-install">
                            <summary>Use Terminal instead</summary>
                            <TerminalSetup
                              app={external}
                              launch={() => launch(external)}
                            />
                          </details>
                        ) : (
                          <>
                            <TerminalSetup
                              app={external}
                              launch={() => launch(external)}
                            />
                            {mac && (
                              <p className="agent-context-note">
                                Already installed the Mac app?{" "}
                                <button
                                  type="button"
                                  className="agent-link"
                                  onClick={() => selectApp(external, true)}
                                >
                                  Open Agent controls
                                </button>
                              </p>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </>
                )}
                {!mobile && (
                  <details className="connector-install" open={!trusted}>
                    <summary>Other ways to connect</summary>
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
