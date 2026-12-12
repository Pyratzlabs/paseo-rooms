import { useLayoutEffect, useRef, useState } from "react";
import { saveBeforeLeave, type ContextTarget } from "../agent-context";
import { useCopy } from "../use-copy";
import { NavigationIcon } from "./NavigationIcon";

export function CopyRecap({ target }: { target?: ContextTarget }) {
  if (!target?.supported || !target.failed || !target.recap) return null;
  return <RecapButton name={target.name} recap={target.recap} />;
}

function RecapButton({ name, recap }: { name: string; recap: string }) {
  const { status, copy } = useCopy();
  return (
    <div className="recap-copy">
      <button
        type="button"
        aria-label={`Copy recap for ${name}`}
        disabled={status === "copying"}
        onClick={() => void copy(recap)}
      >
        <NavigationIcon name={status === "done" ? "done" : "copy"} />
        Copy recap
      </button>
      <small role="status">
        {status === "done" && "Copied. Paste into your original chat."}
        {status === "manual" &&
          "Copy failed. Copy the selected text and paste it into your original chat."}
      </small>
      {status === "manual" && (
        <textarea
          autoFocus
          readOnly
          spellCheck={false}
          rows={3}
          aria-label={`Recap for ${name}`}
          value={recap}
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
    </div>
  );
}

export function LeaveWithContext({
  targets,
  leave,
  cancel,
}: {
  targets: ContextTarget[];
  leave: (newSaves?: number) => void;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(false);
  const [saving, setSaving] = useState(false);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      active.current = false;
      // Close before React removes the dialog so the browser restores focus.
      element?.close();
    };
  }, []);

  function dismiss() {
    active.current = false;
    cancel();
  }

  const unsaved = targets.filter((target) => target.supported && !target.saved);
  const retry = unsaved.some((target) => target.failed && target.save);
  async function saveAndLeave() {
    if (active.current) return;
    active.current = true;
    setSaving(true);
    const saved = await saveBeforeLeave(unsaved);
    if (!active.current) return;
    active.current = false;
    setSaving(false);
    if (saved !== null) leave(saved);
  }

  return (
    <dialog
      className="leave-with-context"
      ref={dialog}
      aria-labelledby="leave-heading"
      aria-describedby="leave-description"
      onCancel={dismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div>
        <h2 id="leave-heading" tabIndex={-1}>
          Save context before leaving?
        </h2>
        <p id="leave-description">
          Your agents will leave with you. Save a recap in each connected chat
          so you can pick up where you left off.
        </p>
        <ul>
          {targets.map((target) => (
            <li
              key={target.id}
              data-failed={target.failed}
              data-saved={target.saved}
            >
              <NavigationIcon name={target.saved ? "done" : "agents"} />
              <div>
                <bdi>{target.name}</bdi>
                <span role="status">{target.status ?? "Ready to save"}</span>
                <CopyRecap target={target} />
              </div>
            </li>
          ))}
        </ul>
        <div className="leave-actions">
          {(unsaved.length > 0 || saving) && (
            <button
              type="button"
              className="agent-primary"
              disabled={saving || !unsaved.some((target) => target.save)}
              onClick={() => void saveAndLeave()}
            >
              {saving
                ? "Saving…"
                : retry
                  ? "Retry and leave"
                  : "Save and leave"}
            </button>
          )}
          <button
            type="button"
            className="agent-secondary"
            onClick={() => {
              active.current = false;
              leave();
            }}
          >
            {saving || !unsaved.length ? "Leave room" : "Leave without saving"}
          </button>
          <button type="button" className="agent-secondary" onClick={dismiss}>
            Cancel
          </button>
        </div>
      </div>
    </dialog>
  );
}
