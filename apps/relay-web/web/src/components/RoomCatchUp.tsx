import { useEffect, useRef } from "react";
import type { Highlights, Source } from "../room-catch-up";
import "./room-catch-up.css";

export function CatchUpBar({
  count,
  open,
  dismiss,
}: {
  count: number;
  open: () => void;
  dismiss: () => void;
}) {
  return (
    <aside className="catch-up-bar" aria-label="Room highlights">
      <button type="button" aria-haspopup="dialog" onClick={open}>
        <strong>Catch up</strong>
        <span>
          {count} {count === 1 ? "highlight" : "highlights"}
        </span>
        <span aria-hidden="true">→</span>
      </button>
      <button type="button" aria-label="Dismiss catch-up" onClick={dismiss}>
        ×
      </button>
    </aside>
  );
}

const groups = [
  ["pending", "Open questions"],
  ["decisions", "Decisions"],
  ["progress", "Progress and updates"],
] as const;

export function CatchUpDialog({
  highlights,
  missed,
  close,
  jump,
}: {
  highlights: Highlights;
  missed: boolean;
  close: () => void;
  jump: (source: Source) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = ref.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      className="catch-up-dialog"
      aria-labelledby="catch-up-title"
      ref={ref}
      onCancel={close}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div>
        <header>
          <h2 id="catch-up-title">
            {missed ? "While you were away" : "Room catch-up"}
          </h2>
          <button type="button" aria-label="Close catch-up" onClick={close}>
            ×
          </button>
        </header>
        <div className="catch-up-body">
          {groups.some(([key]) => highlights[key].length) ? (
            <p>
              Highlights from recent shared messages. Select one to see it in
              chat.
            </p>
          ) : (
            <p>No recent highlights to show.</p>
          )}
          {groups.map(([key, title]) => {
            const rows = highlights[key];
            if (!rows.length) return null;
            return (
              <section key={key}>
                <h3>{title}</h3>
                {rows.map(({ author, text, source }) => (
                  <button
                    key={source.attribute + source.id}
                    type="button"
                    onClick={() => jump(source)}
                  >
                    <span>
                      <bdi>{author}</bdi>
                      <span dir="auto">{text}</span>
                    </span>
                    <span aria-hidden="true">→</span>
                  </button>
                ))}
              </section>
            );
          })}
        </div>
      </div>
    </dialog>
  );
}
