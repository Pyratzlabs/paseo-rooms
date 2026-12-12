import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import {
  HANDOFF_ENDPOINT,
  HANDOFF_ORIGIN,
  launchKey,
  sealJoin,
  type RoomJoin,
} from "../../src/relay/connector-handoff";
import { ownerLink, type OwnerSend } from "../../shared/owner-link";
import type { PanelState } from "../../../room-connector/panel/server";
export type {
  PanelQuestion,
  PanelState,
  SessionPage,
} from "../../../room-connector/panel/server";

export interface PrivateAgent {
  id: string;
  provider: RoomJoin["provider"];
  state?: PanelState;
  error?: string;
  online: boolean;
  request: (input: Record<string, unknown>) => Promise<unknown>;
}
type Controls = {
  agents: PrivateAgent[];
  pair: (code: string, join: RoomJoin) => string;
  forget: (id: string) => void;
};
type Saved = Pick<PrivateAgent, "id" | "provider"> & { control: string };
export const InlineAgents = createContext<Controls>({
  agents: [],
  pair() {
    throw Error("No room");
  },
  forget() {},
});
export const useInlineAgents = () => useContext(InlineAgents);

// Each connector is paired only with this browser tab. Keep session names,
// draft replies, the initial pairing code and the invitation out of storage.
export function privateControls(scope: string) {
  const storageKey = "paseo-rooms:controls:" + scope;
  const clients = new Map<
    string,
    { view: PrivateAgent; saved: Saved; paired: boolean; close: () => void }
  >();
  let snapshot: PrivateAgent[] = [];
  const listeners = new Set<() => void>();
  function notify() {
    snapshot = Array.from(clients.values(), (c) => c.view);
    for (const listener of listeners) listener();
  }
  function save() {
    const saved = Array.from(clients.values())
      .filter(
        (c) =>
          c.paired && c.view.state?.status !== "disconnected" && !c.view.error,
      )
      .map((c) => c.saved);
    try {
      if (saved.length)
        sessionStorage.setItem(storageKey, JSON.stringify(saved));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* The current page also works with storage disabled. */
    }
  }
  function attach(saved: Saved, upload?: Promise<void>) {
    const { id, provider, control } = saved;
    let send: OwnerSend | undefined;
    let close: (() => void) | undefined;
    let next = 0;
    const pending = new Map<number, { finish: (result?: unknown) => void }>();
    const client = {
      saved,
      paired: !upload,
      view: { id, provider, online: false, request } as PrivateAgent,
      close() {
        close?.();
        cancel();
      },
    };
    function cancel() {
      send = undefined;
      for (const call of pending.values()) call.finish();
    }
    function update(patch: Partial<PrivateAgent>) {
      if (clients.get(id) !== client) return;
      if (patch.state) client.paired = true;
      client.view = { ...client.view, ...patch };
      if (patch.state?.status === "disconnected") client.view.online = false;
      if (patch.state?.status === "disconnected" || patch.error) client.close();
      save();
      notify();
    }
    function request(action: Record<string, unknown>) {
      return new Promise<unknown>((resolve, reject) => {
        if (!send || pending.size >= 8)
          return reject(new Error("Reconnecting"));
        const id = ++next;
        const timer = setTimeout(() => finish(), 25_000);
        function finish(value?: unknown) {
          clearTimeout(timer);
          pending.delete(id);
          if (value === undefined) reject(new Error("Request not confirmed"));
          else resolve(value);
        }
        pending.set(id, { finish });
        send({ id, action });
      });
    }
    clients.set(id, client);
    notify();
    void Promise.resolve(upload)
      .then(() => {
        if (clients.get(id) !== client) return;
        close = ownerLink(control, "browser", {
          ready(reply) {
            send = reply;
          },
          receive(value) {
            if (!value || typeof value !== "object") return;
            if ("state" in value)
              update({ state: value.state as PanelState, online: true });
            if ("id" in value && typeof value.id === "number") {
              const result = "result" in value ? value.result : undefined;
              if (result && typeof result === "object" && "status" in result) {
                pending.get(value.id)?.finish(result);
                update({ state: result as PanelState, online: true });
              } else pending.get(value.id)?.finish(result);
            }
          },
          offline() {
            cancel();
            update({ online: false });
          },
          expired() {
            update({
              online: false,
              state: undefined,
              error:
                "Connector unavailable. Run the command again and paste the new code.",
            });
          },
        });
      })
      .catch(() =>
        update({
          error:
            "Couldn’t pair. Run the command again and paste the new private code.",
        }),
      );
  }
  return {
    subscribe(callback: () => void) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    snapshot: () => snapshot,
    start() {
      if (!scope || location.origin !== HANDOFF_ORIGIN) return;
      try {
        const items = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
        if (Array.isArray(items))
          for (const item of items.slice(0, 4))
            if (
              /^[\w-]{43}$/.test(item?.control) &&
              typeof item.id === "string" &&
              ["codex", "claude"].includes(item.provider)
            )
              attach(item);
      } catch {
        /* No restorable connectors. */
      }
      return () => {
        for (const c of clients.values()) c.close();
        clients.clear();
        snapshot = [];
      };
    },
    pair(code: string, join: RoomJoin) {
      if (
        !scope ||
        location.origin !== HANDOFF_ORIGIN ||
        !/^prc1_[\w-]{43}$/.test(code)
      )
        throw Error("Invalid pairing");
      for (const [id, c] of clients)
        if (c.view.error || c.view.state?.status === "disconnected")
          clients.delete(id);
      if (clients.size >= 4) throw Error("Limit reached");
      const control = launchKey();
      const id = crypto.randomUUID();
      const destination = { ...join, control };
      // One-use encrypted delivery. The subsequent control capability is
      // independent of the clipboard value and never put in a URL.
      const upload = sealJoin(code.slice(5), destination).then(async (body) => {
        const result = await fetch(HANDOFF_ENDPOINT, {
          method: "POST",
          body,
          credentials: "omit",
          headers: { "content-type": "application/octet-stream" },
          redirect: "error",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: AbortSignal.timeout(8000),
        });
        if (result.status !== 201) throw Error("Pairing unavailable");
      });
      attach({ id, provider: join.provider, control }, upload);
      return id;
    },
    forget(id: string) {
      clients.get(id)?.close();
      clients.delete(id);
      save();
      notify();
    },
    clear() {
      for (const c of clients.values()) c.close();
      clients.clear();
      save();
      notify();
    },
  };
}

export function useRoomControls(scope: string) {
  const store = useMemo(() => privateControls(scope), [scope]);
  useEffect(() => store.start(), [store]);
  const agents = useSyncExternalStore(store.subscribe, store.snapshot);
  return useMemo(
    () => ({
      agents,
      pair: store.pair,
      forget: store.forget,
      clear: store.clear,
    }),
    [agents, store],
  );
}
