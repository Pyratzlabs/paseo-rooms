import { useCallback, useEffect, useRef, useState } from "react";
import { RoomAttention, type RoomNotice } from "./room-attention";
import { validId } from "../../shared/room-attachments";

import { roomAlertStorageKey } from "./secure-invite";

const preference = "paseo-rooms:desktop-alerts";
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
  const [notices, setNotices] = useState<RoomNotice[]>([]);
  const [enabled, setEnabled] = useState(desktopEnabled);
  const [permission, setPermission] = useState(() =>
    "Notification" in window ? Notification.permission : undefined,
  );
  const desktop = useRef<Notification | null>(null);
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
  useEffect(() => {
    const savePosition = () => {
      try {
        const key = roomAlertStorageKey(roomId, "last-event");
        if (key && attention.lastTimestamp !== null)
          sessionStorage.setItem(key, String(attention.lastTimestamp));
      } catch {
        /* Storage may be disabled in this tab. */
      }
    };
    window.addEventListener("pagehide", savePosition);
    return () => window.removeEventListener("pagehide", savePosition);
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
  const dismiss = useCallback(
    (key: string) =>
      setNotices((current) => current.filter((n) => n.key !== key)),
    [],
  );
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
    } catch {
      setEnabled(false);
    }
  }
  return { attention, notices, dismiss, enabled, permission, toggleDesktop };
}
