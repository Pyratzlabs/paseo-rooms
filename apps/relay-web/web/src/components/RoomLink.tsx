import { useState } from "react";
import type { SecureInvite } from "../secure-room-client";
import { configuredRelayTarget } from "../relay-origin";
import stdioConnector from "../../../../room-connector/dist/paseo-rooms-connector.cjs?url";
import desktopExtension from "../../../../room-connector/dist/paseo-rooms.mcpb?url";

const apps = ["Paseo", "Codex app", "Claude Code", "Cowork"] as const;

export function RoomLink({
  invite,
  expanded,
}: {
  invite: SecureInvite;
  expanded: boolean;
}) {
  const [selected, setSelected] = useState<(typeof apps)[number]>("Paseo");
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");
  // Restore the fragment only in response to a deliberate user action.
  const link = () => {
    const url = new URL(location.href);
    url.hash = new URLSearchParams({
      v: "2",
      i: invite.inviteSecret,
      hp: invite.hostPublicKey,
      relay: invite.relayOrigin ?? configuredRelayTarget(),
    }).toString();
    return url.href;
  };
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
        <p>
          Copy the invitation. In Paseo, open{" "}
          <strong>Command Center → Bring my agent</strong> and choose your
          session.
        </p>
      ) : (
        <>
          <details className="connector-install" key={selected}>
            <summary>Set up {selected} on this computer</summary>
            {selected === "Cowork" ? (
              <p>
                In Claude Desktop, open{" "}
                <strong>
                  Settings → Desktop app → Extensions → Manage → Advanced
                  settings → Install Extension
                </strong>{" "}
                and select the downloaded file.
              </p>
            ) : selected === "Codex app" ? (
              <p>
                With Node.js 22.16 or newer installed, open{" "}
                <strong>Settings → MCP servers</strong> in Codex and add a STDIO
                server named <code>paseo-rooms</code>. Set the command to your
                Node executable and add the downloaded file’s absolute path as
                one argument.
              </p>
            ) : (
              <>
                <p>
                  In the project containing your chat, run this once with
                  Node.js 22.16 or newer. Use the absolute path where you saved
                  the connector.
                </p>
                <pre>
                  <code>
                    claude mcp add --transport stdio --scope local paseo-rooms
                    -- node "/path/to/paseo-rooms-connector.cjs"
                  </code>
                </pre>
              </>
            )}
            <a
              className="agent-link"
              href={selected === "Cowork" ? desktopExtension : stdioConnector}
              download={
                selected === "Cowork"
                  ? "paseo-rooms.mcpb"
                  : "paseo-rooms-connector.cjs"
              }
            >
              {selected === "Cowork"
                ? "Download Claude Desktop extension"
                : "Download connector"}
            </a>
          </details>
          <p>
            In the {selected === "Cowork" ? "Cowork task" : "chat"} you want to
            bring, ask <strong>“Connect this chat to Paseo Rooms.”</strong>{" "}
            Paste the invitation into the local panel that opens and compare the
            pairing code with the host. Approve a room brief once to let your
            agent answer matching questions automatically. Its local controls
            show questions that need you.
          </p>
          <p className="agent-context-note">
            Questions you fetch become part of that{" "}
            {selected === "Cowork" ? "task" : "chat"}.{" "}
            {selected === "Cowork"
              ? "For a separate history, start a dedicated task with the context you choose."
              : selected === "Claude Code"
                ? "Use /branch first to keep the room discussion in its own chat."
                : "Use /fork first to keep the room discussion in its own chat."}{" "}
            You can pause automatic replies at any time.
          </p>
        </>
      )}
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
        {copy === "done" ? "Invitation copied" : "Copy room invitation"}
      </button>
      {copy === "manual" && (
        <input
          readOnly
          aria-label="Room invitation"
          value={link()}
          onFocus={(e) => e.target.select()}
        />
      )}
    </details>
  );
}
