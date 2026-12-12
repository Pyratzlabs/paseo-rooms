import { useRef, useState } from "react";
import { useCopy } from "../use-copy";

export function TerminalSetup({
  provider,
  join,
  mac,
  pair,
}: {
  provider: "Codex" | "Claude Code";
  join: string | null;
  mac: boolean;
  pair: (key: string) => void;
}) {
  const command = useCopy();
  const preview = useRef<HTMLDetailsElement>(null);
  const commandField = useRef<HTMLTextAreaElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");

  if (!join)
    return (
      <p role="alert">
        This page can’t verify the connector. Reopen your room on the official
        Paseo Rooms site or choose another way to connect below.
      </p>
    );

  function readyForCode() {
    setError("");
    if (preview.current) preview.current.open = false;
    codeField.current?.focus();
  }

  function accept(input: HTMLInputElement, text: string) {
    // Do not keep the code in rendered state, history, or a form submission.
    input.value = "";
    const key = text.trim();
    if (/^prc1_[A-Za-z0-9_-]{43}$/.test(key)) {
      try {
        pair(key);
        return;
      } catch (reason) {
        // Never echo a pasted secret in the error.
        setError(
          reason instanceof Error && reason.message === "Limit reached"
            ? "Disconnect one of your four agents before adding another."
            : "Couldn’t pair. Check that the room is live and try again.",
        );
        return;
      }
    }
    setError(
      key === join
        ? "That’s the command. After you run it in Terminal, wait a moment and paste again."
        : "Paste the complete private code from Terminal. If it expired, run the command again.",
    );
  }

  return (
    <section
      className="setup-step connector-setup"
      aria-label={provider + " setup"}
    >
      <h3>Connect {provider}</h3>
      <ol className="pairing-steps">
        <li>
          <strong>Start the connector</strong>
          <p>
            Paste the command into Terminal and press Return. Leave Terminal
            open.
          </p>
          <div className="setup-actions">
            <button
              type="button"
              className="agent-primary"
              disabled={command.status === "copying"}
              onClick={async () => {
                if (await command.copy(join)) {
                  readyForCode();
                } else {
                  if (preview.current) preview.current.open = true;
                  commandField.current?.focus();
                  commandField.current?.select();
                }
              }}
            >
              <span aria-live="polite">
                {command.status === "done"
                  ? "Command copied"
                  : command.status === "copying"
                    ? "Copying…"
                    : "Copy command"}
              </span>
            </button>
            <details className="setup-preview" ref={preview}>
              <summary>View command</summary>
              <p className="agent-context-note">
                This verifies the connector and downloads it only if needed.
              </p>
              {command.status === "manual" && (
                <p role="status">
                  Automatic copy failed. Press {mac ? "⌘C" : "Ctrl+C"} to copy
                  the selected command.
                </p>
              )}
              <textarea
                ref={commandField}
                className="setup-command"
                aria-label="Terminal command"
                dir="ltr"
                readOnly
                spellCheck={false}
                rows={4}
                value={join}
                onFocus={(event) => event.currentTarget.select()}
                onCopy={(event) => {
                  const field = event.currentTarget;
                  if (
                    field.selectionStart !== 0 ||
                    field.selectionEnd !== join.length
                  )
                    return;
                  // Let the browser finish copying the selection before moving focus.
                  window.requestAnimationFrame(() => {
                    command.copied();
                    readyForCode();
                  });
                }}
              />
            </details>
          </div>
        </li>
        <li>
          <strong>Return here and paste your private code</strong>
          <p id="pairing-help">
            {mac
              ? "Your Mac copies the code automatically. Press ⌘V here within 90 seconds."
              : "Copy the code shown in Terminal and paste it below within 90 seconds."}
          </p>
          <input
            ref={codeField}
            aria-label="Private code from Terminal"
            aria-describedby="pairing-help"
            type="password"
            dir="ltr"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={
              mac ? "Paste code here (⌘V)" : "Paste code here (Ctrl+V)"
            }
            aria-invalid={Boolean(error)}
            onPaste={(event) => {
              event.preventDefault();
              event.stopPropagation();
              accept(
                event.currentTarget,
                event.clipboardData.getData("text/plain"),
              );
            }}
            onChange={(event) => {
              const input = event.currentTarget;
              if (input.value.length >= 48) accept(input, input.value);
              else setError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                accept(event.currentTarget, event.currentTarget.value);
              }
            }}
          />
          {error && <p role="alert">{error}</p>}
          <p className="agent-context-note">Never share this code in chat.</p>
        </li>
      </ol>
      <p className="agent-context-note">
        Requires Node.js 22.16+ and{" "}
        {provider === "Codex" ? "the Codex CLI" : "Claude Code"} signed in on
        this computer.
        {provider === "Codex" &&
          " For regular ChatGPT chats, see Other ways to connect."}
      </p>
    </section>
  );
}
