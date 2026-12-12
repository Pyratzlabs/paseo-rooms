import { randomUUID } from "node:crypto";
import { unref } from "./room-timers.js";
import { guestQuotes } from "../shared/guest-recap.js";
import type { RoomAgentCollaboration } from "../shared/room-agents.js";

type Receipt =
  | "context_empty"
  | "context_unavailable"
  | "context_failed"
  | "context_writer_busy"
  | "saved";

// A single connected guest. No recap is addressed by display name, stored
// on the relay or sent after revocation. After reconnect, replaying the
// bounded window is harmless because the connector de-duplicates quotes.
export class GuestHandoff {
  private sent = new Set<string>();
  private version = 0;
  private saved = 0;
  private retry?: { id: string; version: number };
  private pending?: {
    id: string;
    version: number;
    finish: (result: Receipt) => void;
    result: Promise<Receipt>;
  };

  constructor(
    private readonly send: (kind: string, payload: unknown) => void,
  ) {}

  get upToDate() {
    return !!this.saved && this.version === this.saved;
  }

  get queued() {
    return this.retry?.version === this.version;
  }

  update(snapshot: RoomAgentCollaboration, id: string) {
    if (!snapshot.agents.some((a) => a.id === id && !a.offline)) return;
    const relevant = guestQuotes(snapshot, id);
    const current = new Set<string>();
    const quotes = relevant.filter((q) => {
      const key = q.id + (q.own ? "/self" : "/other");
      current.add(key);
      return !this.sent.has(key);
    });
    this.sent = current;
    if (!quotes.length) return;
    this.version++;
    // A resumed connector can see a full window in one go. Keep the newest
    // contributions inside the same budget as the private session note.
    let budget = 11000;
    let first = quotes.length;
    while (first > 0) {
      budget -= JSON.stringify(quotes[first - 1]).length;
      if (budget < 0) break;
      first--;
    }
    if (first < quotes.length)
      this.send("agent_context", { quotes: quotes.slice(first) });
  }

  request(): Promise<Receipt> {
    if (!this.version) return Promise.resolve("context_empty");
    if (this.upToDate) return Promise.resolve("saved");
    if (this.pending) return this.pending.result;
    this.retry = undefined;
    const id = randomUUID();
    let resolve!: (value: Receipt) => void;
    const promise = new Promise<Receipt>((done) => {
      resolve = done;
    });
    const timer = setTimeout(() => this.cancel(), 14_000);
    unref(timer);
    this.pending = {
      id,
      version: this.version,
      result: promise,
      finish: (receipt) => {
        clearTimeout(timer);
        this.pending = undefined;
        resolve(receipt);
      },
    };
    this.send("agent_save_context", { requestId: id });
    return promise;
  }

  // Only an asynchronous success for the current version needs a separate
  // owner update. The original request already returned a busy status.
  confirm(requestId: string, ok: boolean, code?: unknown): boolean {
    if (ok && this.retry?.id === requestId) {
      this.saved = this.retry.version;
      this.retry = undefined;
      return this.upToDate;
    }
    const pending = this.pending;
    if (pending?.id !== requestId) return false;
    if (!ok) {
      if (code === "context_writer_busy")
        this.retry = { id: requestId, version: pending.version };
      pending.finish(code === "context_writer_busy" ? code : "context_failed");
      return false;
    }
    this.saved = pending.version;
    if (this.upToDate) {
      pending.finish("saved");
      return false;
    }
    // A new reply arrived while the local write was in progress. Include
    // it before acknowledging Save and leave, within the original timeout.
    pending.id = randomUUID();
    pending.version = this.version;
    this.send("agent_save_context", { requestId: pending.id });
    return false;
  }

  cancel() {
    this.retry = undefined;
    this.pending?.finish("context_unavailable");
  }
}
