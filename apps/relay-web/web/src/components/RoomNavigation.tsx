import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { IntelligenceSwitcher } from "./IntelligenceSwitcher";
import { NavigationIcon } from "./NavigationIcon";
import { RoomMark } from "./RoomMark";

const preferenceKey = "paseo-rooms:sidebar";

function readPreference() {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved !== null) return saved === "collapsed";
  } catch {
    // The navigation remains usable with storage blocked.
  }
}

function useScreen(query: string) {
  const [matches, setMatches] = useState(
    () => typeof window !== "undefined" && window.matchMedia(query).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
}

export function RoomNavigation({
  children,
  drawer,
}: {
  children?: ReactNode;
  drawer?: RefObject<HTMLDialogElement | null>;
}) {
  const fallback = useRef<HTMLDialogElement>(null);
  const dialog = drawer ?? fallback;
  const closeControl = useRef<HTMLButtonElement>(null);
  const desktop = useScreen("(min-width: 840px)");
  const wide = useScreen("(min-width: 1360px)");
  const [choice, setChoice] = useState(readPreference);
  const collapsed = desktop && (choice ?? !wide);
  const toggle = useCallback(() => {
    setChoice(!collapsed);
    try {
      localStorage.setItem(preferenceKey, collapsed ? "expanded" : "collapsed");
    } catch {
      // Only persist the layout choice when local storage is available.
    }
  }, [collapsed]);

  const hasSidebar = !!children;
  useEffect(() => {
    if (!desktop || !hasSidebar) return;
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "b" ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            event.target.closest("input,textarea,select,dialog")))
      )
        return;
      event.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [desktop, hasSidebar, toggle]);

  const close = () => dialog.current?.close();
  const closeButton = (
    <button
      className="drawer-close"
      ref={closeControl}
      type="button"
      aria-label="Close navigation"
      onClick={close}
    >
      <NavigationIcon name="close" />
    </button>
  );
  const navigation = (
    <div
      className={hasSidebar ? "room-navigation" : "room-navigation apps-only"}
      data-collapsed={collapsed}
    >
      <IntelligenceSwitcher />
      {hasSidebar ? (
        <aside className="room-sidebar" aria-label="Room navigation">
          <div className="sidebar-brand">
            <RoomMark />
            <strong>Paseo Rooms</strong>
            {!desktop && closeButton}
          </div>
          {desktop && (
            <button
              type="button"
              className="sidebar-toggle"
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-keyshortcuts="Control+B Meta+B"
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={toggle}
            >
              <NavigationIcon name="chevron" />
            </button>
          )}
          <div
            className="sidebar-content"
            onClickCapture={(event) => {
              if (
                collapsed &&
                event.target instanceof Element &&
                event.target.closest("summary")
              )
                toggle();
            }}
          >
            {children}
          </div>
        </aside>
      ) : (
        !desktop && closeButton
      )}
    </div>
  );

  if (desktop) return navigation;
  return (
    <>
      <button
        className="drawer-trigger"
        type="button"
        aria-label="Open navigation"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          closeControl.current?.focus({ preventScroll: true });
        }}
      >
        <NavigationIcon name="menu" />
      </button>
      <dialog
        className="room-drawer"
        ref={dialog}
        aria-label="Navigation"
        onClick={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        {navigation}
      </dialog>
    </>
  );
}
