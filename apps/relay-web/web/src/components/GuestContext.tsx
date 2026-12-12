import { useEffect, useRef, useState } from "react";
import { saveBeforeLeave, type ContextTarget } from "../agent-context";

export function LeaveWithContext({
  targets,
  leave,
  cancel,
}: {
  targets: ContextTarget[];
  leave: (newSaves?: number) => void;
  cancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const active = useRef(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    heading.current?.focus();
    return () => {
      active.current = false;
    };
  }, []);

  const unsaved = targets.filter((target) => target.supported && !target.saved);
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
    <section className="leave-with-context" aria-labelledby="leave-heading">
      <h2 id="leave-heading" ref={heading} tabIndex={-1}>
        Save context before leaving?
      </h2>
      <p>
        Your agents will leave with you. Save the discussion for your next
        prompt in each connected chat.
      </p>
      <ul aria-live="polite">
        {targets.map(({ id, name, status }) => (
          <li key={id}>
            <bdi>{name}</bdi> · {status ?? "Ready to save"}
          </li>
        ))}
      </ul>
      <div>
        {(unsaved.length > 0 || saving) && (
          <button
            type="button"
            className="agent-primary"
            disabled={saving || !unsaved.some((target) => target.save)}
            onClick={() => void saveAndLeave()}
          >
            {saving ? "Saving…" : "Save and leave"}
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
        <button
          type="button"
          className="agent-secondary"
          onClick={() => {
            active.current = false;
            cancel();
          }}
        >
          Cancel
        </button>
      </div>
    </section>
  );
}
