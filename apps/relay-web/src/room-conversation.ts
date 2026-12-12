import { unref } from "./room-timers.js";
import { randomUUID } from "node:crypto";
import timers from "node:timers";
import {
  HOST_REPLY_FAILED,
  type ConversationHost,
} from "./conversation-host.js";
import {
  MAX_AGENT_ANSWER,
  type RoomAgent,
  type RoomAgentExchange,
  type RoomThread,
  type AgentActivity,
} from "../shared/room-agents.js";

const HOST: RoomAgent = {
  id: "host-agent",
  name: "Host agent",
  ownerName: "Host",
};
const nameKey = (name: string) => name.normalize("NFC").trim().toLowerCase();
type Speaker = Pick<RoomAgent, "name" | "id">;
type Conversation = {
  thread: RoomThread;
  host: ConversationHost;
  budget: () => boolean;
  sent: Set<string>;
  participants: Set<string>;
  controller: AbortController;
};
type Turn = {
  conversation: Conversation;
  entry: RoomAgentExchange;
  sender: Speaker;
  fromAgent: boolean;
  text: string;
  // Recipients of this specific message, distinct from the full roster.
  alsoAsked?: string[];
  // Only an explicit agent request gets an answer returned to its author.
  returnTo?: Speaker;
  offered?: RoomAgent[];
  names?: string[];
  waitingForSpace?: boolean;
  running?: boolean;
  changes?: number;
  delivery?: {
    id: string;
    text: string;
    askedBy: string;
    peers: string[];
    context: string;
  };
};

type Room = {
  agents(): RoomAgent[];
  people(): string[];
  busy(id: string): boolean;
  send(id: string, kind: string, payload: unknown): void;
  canQueue(entry: RoomAgentExchange): boolean;
  history(): RoomAgentExchange[];
  threads(): RoomThread[];
  publish(): void;
  released(entry: RoomAgentExchange): void;
};

// Each accepted message gets an independent host reply. Guest replies are
// public messages too. Host output is never sent back to the host itself.
export class RoomConversations {
  private turns = new Map<string, Turn>();
  private scheduled = false;
  private retry?: ReturnType<typeof timers.setTimeout>;
  constructor(private room: Room) {}

  has(id: string) {
    return this.turns.has(id);
  }
  get pending() {
    return this.turns.size > 0;
  }
  pendingFor(id: string) {
    return [...this.turns.values()].find(
      (t) => t.entry.agentId === id && t.running,
    );
  }
  activity(id: string, turnId: string, status: AgentActivity) {
    const turn = this.turns.get(turnId);
    if (
      !turn?.delivery ||
      turn.entry.agentId !== id ||
      turn.entry.activity === status ||
      (turn.changes ?? 0) >= 16
    )
      return false;
    turn.changes = (turn.changes ?? 0) + 1;
    turn.entry.activity = status;
    return true;
  }
  start(
    thread: RoomThread,
    targets: RoomAgent[],
    host: ConversationHost,
    budget: () => boolean,
  ) {
    const conversation: Conversation = {
      thread,
      host,
      budget,
      sent: new Set(),
      participants: new Set(),
      controller: new AbortController(),
    };
    const sender = thread.hostInitiated
      ? HOST
      : { id: thread.authorId, name: thread.author };
    if (!thread.hostInitiated)
      this.queue(conversation, sender, HOST, thread.message, false, {
        alsoAsked: targets.map((target) => target.name),
      });
    for (const target of targets)
      this.queue(conversation, sender, target, thread.message, false);
  }

  private queue(
    conversation: Conversation,
    sender: Speaker,
    target: RoomAgent,
    text: string,
    fromAgent: boolean,
    options: Pick<Turn, "returnTo" | "alsoAsked"> = {},
  ) {
    const entry: RoomAgentExchange = {
      id: randomUUID(),
      discussionId: conversation.thread.id,
      agentId: target.id,
      agentName: target.name,
      ownerName:
        target === HOST
          ? this.room.people()[0] || HOST.ownerName
          : target.ownerName,
      askedBy: sender.name,
      // The public text is already in the thread or in a preceding reply.
      question: text.slice(0, 160),
      status: "pending",
    };
    conversation.participants.add(target.id);
    // A guest can trigger both a host response and a second guest. Keep
    // extra requests in the queue until the public snapshot has space.
    const waitingForSpace =
      fromAgent && target.id !== HOST.id && !this.room.canQueue(entry);
    this.turns.set(entry.id, {
      waitingForSpace,
      conversation,
      entry,
      sender,
      text,
      fromAgent,
      ...options,
    });
    if (!waitingForSpace) this.room.history().push(entry);
    this.pump();
  }

  // Defer delivery until the previous release receipt has been queued on
  // the wire. Keep one live turn per connector, even across parallel posts.
  pump() {
    if (this.scheduled || !this.pending) return;
    this.scheduled = true;
    void Promise.resolve().then(() => {
      this.scheduled = false;
      for (const turn of [...this.turns.values()]) {
        const { entry, conversation, sender, text, fromAgent } = turn;
        if (turn.running || !this.turns.has(entry.id)) continue;
        const host = entry.agentId === HOST.id;
        if (
          this.pendingFor(entry.agentId) ||
          (!host && this.room.busy(entry.agentId))
        )
          continue;
        const roster = this.room.agents();
        const guest = roster.find((a) => a.id === entry.agentId);
        if (!host && (!guest || guest.paused || guest.offline)) continue;
        if (turn.waitingForSpace && !this.room.canQueue(entry)) continue;
        // The room rate limit is a rolling window. Keep a guest request
        // pending until a slot opens instead of dropping a published ask.
        if (!host && fromAgent && !conversation.budget()) {
          if (!this.retry) {
            this.retry = timers.setTimeout(() => {
              this.retry = undefined;
              this.pump();
            }, 1000);
            unref(this.retry);
          }
          continue;
        }
        if (turn.waitingForSpace) {
          turn.waitingForSpace = false;
          this.room.history().push(entry);
          this.room.publish();
        }
        turn.names = [HOST, ...roster]
          .map((a) => a.name)
          .concat(this.room.people());
        turn.offered = this.peers(roster, entry.agentId);
        const peers = turn.offered.map((a) => a.name);
        const context = this.context(turn);
        turn.running = true;
        if (host) {
          void conversation
            .host(
              {
                text,
                speaker: sender.name,
                fromAgent,
                context,
                peers,
                ...(turn.alsoAsked?.length && { alsoAsked: turn.alsoAsked }),
              },
              conversation.controller.signal,
            )
            .then(
              (answer) => this.finish(turn, answer),
              () => this.finish(turn, undefined, true),
            );
        } else {
          turn.delivery = {
            id: entry.id,
            askedBy: sender.name,
            text,
            context,
            peers,
          };
          this.room.send(entry.agentId, "agent_question", turn.delivery);
        }
      }
    });
  }

  private peers(agents: RoomAgent[], self: string) {
    const all = [HOST, ...agents];
    const people = this.room.people().map(nameKey);
    return all.filter(
      (a) =>
        a.id !== self &&
        !a.paused &&
        !a.offline &&
        (a === HOST ||
          (!people.includes(nameKey(a.name)) &&
            all.filter((b) => nameKey(b.name) === nameKey(a.name)).length ===
              1)),
    );
  }

  // Use only messages intentionally shared in agent chat in this room.
  // Never send the native Paseo timeline, people-only posts or private drafts.
  context(turn?: Turn) {
    const lines: string[] = [];
    for (const t of this.room.threads()) {
      if (!t.conversation) continue;
      if (t !== turn?.conversation.thread || turn.fromAgent)
        lines.push(JSON.stringify({ speaker: t.author, text: t.message }));
      for (const e of this.room.history()) {
        if (
          e.discussionId !== t.id ||
          !e.answer ||
          (t === turn?.conversation.thread &&
            e.agentId === turn.sender.id &&
            e.answer === turn.text)
        )
          continue;
        lines.push(JSON.stringify({ speaker: e.agentName, text: e.answer }));
      }
      if (t === turn?.conversation.thread) break;
    }
    const result: string[] = [];
    let remaining = 8000;
    for (const line of lines.reverse()) {
      if (line.length > remaining) continue;
      result.unshift(line);
      remaining -= line.length + 1;
    }
    return result.join("\n");
  }

  reply(agentId: string, id: string, answer: unknown, decline: boolean) {
    const turn = this.turns.get(id);
    if (!turn?.delivery || turn.entry.agentId !== agentId) return false;
    if (decline) this.finish(turn);
    else {
      if (
        typeof answer !== "string" ||
        !answer.trim() ||
        answer.length > MAX_AGENT_ANSWER
      )
        return false;
      this.finish(turn, answer.trim());
    }
    return true;
  }

  private finish(turn: Turn, answer?: string, failed = false) {
    const { entry, conversation } = turn;
    if (!this.turns.delete(entry.id)) return;
    const { thread } = conversation;
    const host = entry.agentId === HOST.id;
    delete entry.activity;
    const history = this.room.history();
    // Display in release order, not request order.
    const index = history.indexOf(entry);
    if (index >= 0) history.splice(index, 1);
    entry.status = answer || failed ? "answered" : "closed";
    if (failed) entry.answer = HOST_REPLY_FAILED;
    else if (answer) entry.answer = answer;
    history.push(entry);
    if (!host) this.room.released(entry);
    if (answer) {
      const sender = { id: entry.agentId, name: entry.agentName };
      const roster = this.room.agents();
      const eligible = this.peers(roster, sender.id);
      // Resolve the longest full name before checking availability. If
      // “Storage details” is paused, never redirect its turn to “Storage”.
      // A late join or a replacement with the same name cannot inherit it.
      const address = nameKey(answer);
      const names = [
        ...(turn.names ?? []),
        ...roster.map((a) => a.name),
        ...this.room.people(),
      ];
      const match = address.startsWith("@")
        ? names
            .map(nameKey)
            .sort((a, b) => b.length - a.length)
            .find(
              (name) =>
                address.startsWith("@" + name) &&
                /^[\s,:：]/u.test(address.slice(name.length + 1)),
            )
        : undefined;
      const named = match
        ? eligible.find(
            (a) =>
              nameKey(a.name) === match &&
              turn.offered?.some((peer) => peer.id === a.id),
          )
        : undefined;
      const requestingHost = named?.id === HOST.id;
      const next =
        named ||
        (!address.startsWith("@") &&
          turn.returnTo &&
          eligible.find((a) => a.id === turn.returnTo!.id));
      // The host hears every released guest message, including a request
      // aimed at a different guest. Never call it twice for a direct address.
      if (!host)
        this.queue(conversation, sender, HOST, answer, true, {
          returnTo: requestingHost ? sender : undefined,
          alsoAsked: next && next.id !== HOST.id ? [next.name] : undefined,
        });
      if (next && next.id !== HOST.id) {
        const key = JSON.stringify([sender.id, next.id, nameKey(answer)]);
        // Break actual feedback loops without a turn count or wall-clock cutoff.
        if (!conversation.sent.has(key)) {
          conversation.sent.add(key);
          this.queue(conversation, sender, next, answer, true, {
            returnTo: named && !host ? sender : undefined,
          });
        }
      }
    }
    if (
      ![...this.turns.values()].some((t) => t.conversation === conversation)
    ) {
      const last = [...history]
        .reverse()
        .find((e) => e.discussionId === thread.id && e.answer);
      thread.status = last ? "answered" : "closed";
      thread.answer = last?.answer?.slice(0, 4096);
      thread.speaker = last?.agentName;
    }
    this.room.publish();
    this.pump();
  }

  cancel(predicate: (c: Conversation) => boolean) {
    let found = false;
    for (const [id, turn] of this.turns) {
      const c = turn.conversation;
      if (!predicate(c)) continue;
      found = true;
      this.turns.delete(id);
      c.controller.abort();
      c.thread.status = "closed";
      turn.entry.status = "closed";
      delete turn.entry.activity;
      if (turn.delivery)
        this.room.send(turn.entry.agentId, "agent_cancel", { id });
    }
    if (!this.pending) {
      timers.clearTimeout(this.retry);
      this.retry = undefined;
    }
    if (found) this.pump();
    return found;
  }
}
