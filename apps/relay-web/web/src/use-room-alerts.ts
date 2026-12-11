import { useCallback, useEffect, useRef, useState } from "react";
import { RoomAttention, type RoomNotice } from "./room-attention";
import {
  catchUpScope,
  parseReadingPoint,
  type CatchUpScope,
  type ReadingPoint,
} from "./room-catch-up";
import { validId } from "../../shared/room-attachments";

import { roomAlertStorageKey } from "./secure-invite";
import type { RoomAgentCollaboration } from "../../shared/room-agents";

const preference = "paseo-rooms:desktop-alerts";

// Keep timers stable through unrelated chat messages. Fast automatic replies
// need no human attention, and closing a turn must retire its reminder.
export function useOwnerReminders(
  state: RoomAgentCollaboration | undefined,
  briefQuestionId: string | undefined,
  attention: RoomAttention,
  dismiss: (key: string) => void,
) {
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const active = timers.current;
    return () => {
      active.forEach((timer) => window.clearTimeout(timer));
      active.clear();
    };
  }, []);
  useEffect(() => {
    const pending = new Set(
      state?.exchanges
        .filter(
          (x) =>
            x.status === "pending" &&
            x.id !== briefQuestionId &&
            state.ownedAgents?.some(
              (a) => a.id === x.agentId && a.status === "approved",
            ),
        )
        .map((x) => x.id),
    );
    for (const [id, timer] of timers.current) {
      if (pending.has(id)) continue;
      window.clearTimeout(timer);
      timers.current.delete(id);
      dismiss("owner:" + id);
    }
    for (const id of pending) {
      if (!timers.current.has(id))
        timers.current.set(
          id,
          window.setTimeout(() => attention.remindOwner(id), 15_000),
        );
    }
  }, [state, briefQuestionId, attention, dismiss]);
}
function desktopEnabled() {
  try {
    return (
      "Notification" in window &&
      Notification.permission === "granted" &&
      localStorage.getItem(preference) === "on"
    );
  } catch {
    return false;
  }
}

export function useRoomAlerts(roomId: string | null) {
  const [saved] = useState(() => {
    try {
      const key = roomAlertStorageKey(roomId, "reading-point");
      if (key)
        return parseReadingPoint(
          JSON.parse(sessionStorage.getItem(key) ?? "null"),
        );
    } catch {
      // Private browsing may disable storage.
    }
  });
  const [returned, setReturned] = useState<CatchUpScope>();
  const away = useRef<ReadingPoint | undefined>(undefined);
  const [notices, setNotices] = useState<RoomNotice[]>([]);
  const [enabled, setEnabled] = useState(desktopEnabled);
  const [permission, setPermission] = useState(() =>
    "Notification" in window ? Notification.permission : undefined,
  );
  const desktop = useRef<Notification | null>(null);
  // Permission can change outside the room, or in a different tab.
  useEffect(() => {
    function sync() {
      if (!("Notification" in window)) return;
      const active = desktopEnabled();
      setPermission(Notification.permission);
      setEnabled(active);
      if (!active) desktop.current?.close();
    }
    function onStorage(event: StorageEvent) {
      if (event.key === preference || event.key === null) sync();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  const [attention] = useState(() => {
    let pending: string[] = [];
    try {
      const key = roomAlertStorageKey(roomId, "questions");
      const ids: unknown =
        key && JSON.parse(sessionStorage.getItem(key) ?? "[]");
      if (Array.isArray(ids)) pending = ids.filter(validId).slice(-32);
    } catch {
      /* The active tab can still receive alerts when storage is disabled. */
    }
    const tracker = new RoomAttention(
      (notice) => {
        setNotices((current) => [...current.slice(-7), notice]);
        if ((document.hidden || !document.hasFocus()) && desktopEnabled()) {
          try {
            desktop.current?.close();
            const alert = new Notification("Paseo Rooms", {
              body: "You have an update in your room.",
            });
            desktop.current = alert;
            alert.onclick = () => {
              window.focus();
              alert.close();
            };
          } catch {
            /* Browsers without desktop notification support use the tab badge. */
          }
        }
      },
      pending,
      (ids) => {
        try {
          const key = roomAlertStorageKey(roomId, "questions");
          if (key) sessionStorage.setItem(key, JSON.stringify(ids));
        } catch {
          /* In-memory fallback. */
        }
      },
    );
    try {
      const key = roomAlertStorageKey(roomId, "last-event");
      const saved = key && sessionStorage.getItem(key);
      if (saved !== null && Number.isFinite(Number(saved)))
        tracker.lastTimestamp = Number(saved);
    } catch {
      /* Reconnects still use the in-memory position. */
    }
    return tracker;
  });
  const welcome = useCallback(
    (member?: string, createdAt?: string) => {
      const previous = attention.position();
      attention.selfId = member;
      if (!previous) attention.restore(saved);
      if (!away.current)
        setReturned(catchUpScope(previous ?? saved, member, createdAt));
    },
    [attention, saved],
  );
  useEffect(() => {
    const savePosition = () => {
      // The first blur is the reading position. A later pagehide must not
      // mark background answers as read just because the socket stayed open.
      away.current ??= attention.position();
      try {
        if (away.current) {
          const key = roomAlertStorageKey(roomId, "reading-point");
          if (key) sessionStorage.setItem(key, JSON.stringify(away.current));
        } else {
          const key = roomAlertStorageKey(roomId, "last-event");
          if (key && attention.lastTimestamp !== null)
            sessionStorage.setItem(key, String(attention.lastTimestamp));
        }
      } catch {
        /* Storage may be disabled in this tab. */
      }
    };
    const resume = () => {
      if (document.hidden || !document.hasFocus() || !away.current) return;
      setReturned(away.current);
      away.current = undefined;
    };
    const visibility = () => (document.hidden ? savePosition() : resume());
    window.addEventListener("blur", savePosition);
    window.addEventListener("focus", resume);
    window.addEventListener("pagehide", savePosition);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", savePosition);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pagehide", savePosition);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [roomId, attention]);
  const title = useRef(document.title);
  useEffect(() => {
    const original = title.current;
    document.title = notices.length
      ? `(${notices.length}) ${original}`
      : original;
    if (!notices.length) desktop.current?.close();
    return () => {
      document.title = original;
    };
  }, [notices.length]);
  useEffect(() => () => desktop.current?.close(), []);
  const dismiss = useCallback((key: string) => {
    setNotices((current) =>
      current.some((n) => n.key === key)
        ? current.filter((n) => n.key !== key)
        : current,
    );
  }, []);
  async function toggleDesktop() {
    try {
      if (!("Notification" in window)) return;
      const result =
        Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission;
      setPermission(result);
      const next = !enabled && result === "granted";
      localStorage.setItem(preference, next ? "on" : "off");
      setEnabled(next);
      if (!next) desktop.current?.close();
    } catch {
      setEnabled(false);
    }
  }
  return {
    attention,
    notices,
    dismiss,
    enabled,
    permission,
    toggleDesktop,
    welcome,
    returned,
    setReturned,
  };
}
