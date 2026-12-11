import { useEffect } from "react";
import type { RoomNotice } from "../room-attention";

export function RoomNoticeBanner({
  notice,
  count,
  selector,
  inView,
  view,
  dismiss,
}: {
  notice: RoomNotice;
  count: number;
  selector: string;
  inView: boolean;
  view: () => void;
  dismiss: (key: string) => void;
}) {
  useEffect(() => {
    // Leave offscreen requests unread. Reading the message in the active tab clears its badge.
    if (!inView) return;
    const element = document.querySelector(selector);
    if (!element || !("IntersectionObserver" in window)) return;
    let visible = false;
    let timer: number | undefined;
    function update() {
      window.clearTimeout(timer);
      if (visible && !document.hidden && document.hasFocus())
        timer = window.setTimeout(() => dismiss(notice.key), 6000);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, [notice.key, selector, inView, dismiss]);
  return (
    <aside className="room-notice" aria-label="Room alerts">
      <span role="status">
        {notice.label}
        {count > 1 && <small> · {count} updates</small>}
      </span>
      <button type="button" onClick={view}>
        View
      </button>
      <button
        type="button"
        aria-label="Dismiss alert"
        onClick={() => dismiss(notice.key)}
      >
        ×
      </button>
    </aside>
  );
}
