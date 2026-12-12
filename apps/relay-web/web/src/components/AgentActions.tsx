import { useEffect, useId, useRef, useState } from "react";
import type { ContextTarget } from "../agent-context";
import { CopyRecap } from "./GuestContext";
import { NavigationIcon } from "./NavigationIcon";

export function AgentActions({
  name,
  target,
  paused,
  pause,
  remove,
  busy,
  offline,
}: {
  name: string;
  target?: ContextTarget;
  paused?: boolean;
  pause?: () => void;
  remove: () => void;
  busy: boolean;
  offline: boolean;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  // The sidebar scrolls independently and lives in a modal drawer on
  // phones. Keep the native top-layer popover attached to its own button.
  useEffect(() => {
    const anchor = trigger.current;
    const panel = menu.current;
    if (!open || !anchor || !panel) return;
    // Keep multi-line save errors visible next to the newly offered fallback.
    const row = anchor.closest(".directory-entry") ?? anchor;
    const place = () => {
      const bounds = anchor.getBoundingClientRect();
      const entry = row.getBoundingClientRect();
      const sidebar = anchor
        .closest(".sidebar-content")
        ?.getBoundingClientRect();
      if (
        !bounds.width ||
        (sidebar &&
          (bounds.bottom <= sidebar.top || bounds.top >= sidebar.bottom))
      ) {
        panel.hidePopover();
        return;
      }
      const bottom = window.innerHeight - panel.offsetHeight - 8;
      panel.style.top =
        Math.max(
          8,
          Math.min(
            bottom,
            entry.bottom + 4 <= bottom
              ? entry.bottom + 4
              : entry.top - panel.offsetHeight - 4,
          ),
        ) + "px";
      panel.style.left =
        Math.max(
          8,
          Math.min(
            bounds.right - panel.offsetWidth,
            document.documentElement.clientWidth - panel.offsetWidth - 8,
          ),
        ) + "px";
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    const observer = new ResizeObserver(place);
    observer.observe(row);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  function choose(action?: () => void) {
    menu.current?.hidePopover();
    trigger.current?.focus({ preventScroll: true });
    action?.();
  }
  return (
    <div className="agent-actions">
      <button
        type="button"
        ref={trigger}
        className="agent-more"
        popoverTarget={id}
        aria-label={`Actions for ${name}`}
      >
        <NavigationIcon name="more" />
      </button>
      <div
        id={id}
        popover="auto"
        ref={menu}
        className="agent-action-menu"
        role="group"
        aria-label={`${name} actions`}
        onToggle={(event) =>
          setOpen(event.currentTarget.matches(":popover-open"))
        }
      >
        {target?.supported && (
          <button
            type="button"
            disabled={!target.save || target.saving || busy}
            onClick={async () => {
              const result = await target.save?.();
              if (result !== "failed" && menu.current?.matches(":popover-open"))
                choose();
            }}
          >
            <NavigationIcon name={target.saved ? "done" : "saveContext"} />
            {target.saved
              ? "Context saved"
              : target.saving
                ? "Saving…"
                : "Bring back context"}
          </button>
        )}
        <CopyRecap target={target} />
        {pause && (
          <button
            type="button"
            disabled={offline || busy}
            onClick={() => choose(pause)}
          >
            <NavigationIcon name={paused ? "resume" : "pause"} />
            {paused ? "Resume agent" : "Pause agent"}
          </button>
        )}
        <button
          type="button"
          className="agent-remove"
          disabled={busy || target?.saving}
          onClick={() => choose(remove)}
        >
          <NavigationIcon name="removeAgent" /> Remove from room
        </button>
      </div>
    </div>
  );
}
