import { randomBytes } from "node:crypto";
import type {
  RoomAgent,
  RoomAgentExchange,
  RoomThread,
} from "../shared/room-agents.js";
import { MAX_AGENT_QUESTION } from "../shared/room-agents.js";
import { isAcknowledgement } from "../shared/room-routing.js";

const key = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\s.!?。？]+/gu, " ")
    .trim();
const MAX_TURNS = 4;
const MAX_AUTOMATIC_MS = 120_000;
const address = /^@([^@,:\r\n]{1,40})[,:][ \t]+([^@\r\n]+[?？])$/u;
export type DiscussionTask = {
  agentId: string;
  askedBy: string;
  question: string;
};
type Source = { name: string; answer: string };

/** Coordinator for a single question. Never dispatch agent-authored text to a user's
 * native Paseo session. Only already approved, room-scoped responders are eligible. */
export class RoomDiscussion {
  readonly thread: RoomThread;
  private readonly candidates: RoomAgent[];
  private readonly seen = new Set<string>();
  private readonly answers = new Map<string, Source>();
  private deadline = Date.now() + MAX_AUTOMATIC_MS;
  private needsDecision = false;
  private turns = 0;
  readonly participants = new Set<string>();

  constructor(
    authorId: string,
    author: string,
    message: string,
    participantIds: string[],
    agents: RoomAgent[],
    directed: boolean,
    recipients: RoomAgent[],
  ) {
    this.thread = {
      id: randomBytes(16).toString("base64url"),
      authorId,
      author,
      message,
      participantIds,
      timestamp: new Date().toISOString(),
      status: recipients.length ? "pending" : "sent",
    };
    this.candidates = agents.filter(
      (a) =>
        !a.paused &&
        !a.offline &&
        (!directed ||
          (recipients.length > 1 && recipients.some((r) => r.id === a.id))),
    );
  }

  checkpoint() {
    return {
      threadId: this.thread.id,
      candidates: this.candidates,
      deadline: this.deadline,
      seen: [...this.seen],
      answers: [...this.answers],
      participants: [...this.participants],
      turns: this.turns,
      needsDecision: this.needsDecision,
    };
  }

  /** Restore the same thread, without widening the original routing scope,
   * restarting the follow-up clock or spending a second turn on a retry. */
  static resume(
    thread: RoomThread,
    saved: ReturnType<RoomDiscussion["checkpoint"]>,
  ) {
    const d = new RoomDiscussion(
      thread.authorId,
      thread.author,
      thread.message,
      thread.participantIds,
      saved.candidates,
      false,
      [],
    );
    Object.assign(d.thread, thread);
    d.deadline = saved.deadline;
    d.turns = saved.turns;
    d.needsDecision = saved.needsDecision;
    for (const id of saved.participants) d.participants.add(id);
    for (const question of saved.seen) d.seen.add(question);
    for (const [k, answer] of saved.answers) d.answers.set(k, answer);
    return d;
  }

  peers(agentId: string, people: string[]) {
    if (this.turns >= MAX_TURNS || Date.now() > this.deadline) return [];
    return this.candidates
      .filter(
        (a) =>
          a.id !== agentId &&
          !this.participants.has(a.id) &&
          /^[\p{L}\p{M}\p{N} ._()’'\-]+$/u.test(a.name) &&
          !people.some((p) => key(p) === key(a.name)) &&
          this.candidates.filter((c) => key(c.name) === key(a.name)).length ===
            1,
      )
      .map((a) => a.name);
  }

  task(agentId: string, askedBy: string, question: string): DiscussionTask {
    this.turns++;
    this.participants.add(agentId);
    this.seen.add(key(question));
    return { agentId, askedBy, question };
  }

  /** Only a standalone addressed question can delegate. Never interpret quoted text,
   * arbitrary prose, private names, or an answer that simply ends in a question mark. */
  accept(
    entry: RoomAgentExchange,
    available: (id: string) => boolean,
    humanNames: string[],
  ): DiscussionTask | undefined {
    if (!entry.answer || this.thread.status !== "pending") return;
    const text = entry.answer.trim();
    const match = address.exec(text);
    if (match) {
      const name = key(match[1]),
        question = match[2];
      const peers = this.candidates.filter((a) => key(a.name) === name);
      if (
        this.turns >= MAX_TURNS ||
        Date.now() > this.deadline ||
        question.length > MAX_AGENT_QUESTION ||
        this.seen.has(key(question)) ||
        peers.length !== 1 ||
        peers[0].id === entry.agentId ||
        humanNames.some((n) => key(n) === name) ||
        !available(peers[0].id)
      ) {
        this.needsDecision = true;
        return;
      }
      return this.task(peers[0].id, entry.agentName, question);
    }
    const normalized = key(text);
    if (!normalized || isAcknowledgement(text) || this.answers.has(normalized))
      return;
    this.answers.set(normalized, { name: entry.agentName, answer: text });
  }

  finish() {
    const t = this.thread;
    if (t.status !== "pending") return;
    const unique = [...this.answers.values()];
    // Preserve provenance and differences instead of letting an untrusted reply
    // rewrite another participant's statement. Flag conflicting dates/counts or yes/no.
    const facts = new Map<string, string>();
    let numericalConflict = false;
    for (const { answer } of unique) {
      for (const m of answer
        .toLowerCase()
        .matchAll(
          /\b(?:(\d+(?:[.]\d+)?)\s+(seats?|credits?|days?|months?|hours?|users?|places?|dollars?|euros?)|(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}))\b/g,
        )) {
        const unit = m[3] ? "date" : m[2].replace(/s$/, "");
        const value = m[3] ? m[3] + m[4] : m[1];
        if (facts.has(unit) && facts.get(unit) !== value)
          numericalConflict = true;
        facts.set(unit, value);
      }
    }
    const conflict =
      numericalConflict ||
      (unique.some((a) => /^yes\b/i.test(a.answer)) &&
        unique.some((a) => /^no\b/i.test(a.answer)));
    if (!unique.length && !this.needsDecision) {
      t.status = "closed";
      return false;
    }
    t.status = "answered";
    t.speaker =
      unique.length === 1 && !this.needsDecision
        ? unique[0].name
        : "Room summary";
    const limit = Math.floor(3600 / Math.max(1, unique.length));
    const lines = unique.map(
      (s) =>
        (unique.length > 1 ? s.name + " · " : "") +
        (s.answer.length > limit ? s.answer.slice(0, limit) + "…" : s.answer),
    );
    if (conflict)
      lines.push("The answers differ. Can the host confirm which applies?");
    else if (this.needsDecision)
      lines.push(
        "The agents couldn’t resolve this question. The host can help.",
      );
    t.answer = lines.join("\n\n");
    return conflict || this.needsDecision;
  }
}
