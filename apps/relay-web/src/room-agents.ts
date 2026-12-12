import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import timers from "node:timers";
import { RoomDiscussion } from "./room-discussion.js";
import {
  MAX_AGENT_ANSWER,
  MAX_AGENT_QUESTION,
  isSourceMessageId,
  type RoomAgentExchange,
  type OwnedRoomAgent,
  type RoomAgentRegistration,
  type RoomAgentCollaboration,
  type RoomThread,
  type RoomAgent,
} from "../shared/room-agents.js";

type Connector = {
  ownerId?: string;
  // Only the encrypted connector ever receives the bearer capability. The
  // host retains only a verifier, including in its private checkpoint.
  grant?: {
    hash: string;
    link?: object;
    deadline?: number;
    expires?: ReturnType<typeof timers.setTimeout>;
  };
  lastAccepted?: string;
  registration: RoomAgentRegistration;
  send(kind: string, payload: unknown): void;
  close(): void;
  approvalTimer?: ReturnType<typeof timers.setTimeout>;
};

type Exchange = {
  discussion?: RoomDiscussion;
  first: Connector;
  second?: Connector;
  delivery?: { id: string; askedBy: string; text: string; peers?: string[] };
  // Exactly one turn is outstanding at a time. Both connectors are reserved.
  initialQuestion: string;
  hostQuestion: boolean;
  id: string;
  turn: 1 | 2 | 3;
  current: RoomAgentExchange;
  deadline?: number;
  timeout?: ReturnType<typeof timers.setTimeout>;
};

const randomId = () => randomBytes(16).toString("base64url");
// The plugin runtime can return numeric timer handles instead of Node timers.
export function unref(timer: number | { unref?(): void }) {
  if (typeof timer === "object") timer.unref?.();
}
const code = () => randomInt(1_000_000).toString().padStart(6, "0");
const verifier = (secret: string) =>
  createHash("sha256").update(secret).digest("base64url");
const APPROVAL_TIMEOUT = 5 * 60_000;
// The owner may need to answer after a weekend. An approved agent can have
// only one open discussion, and either end can close it earlier.
const TURN_TIMEOUT = 7 * 24 * 60 * 60_000;

// Socket loss and timeouts have no requesting client to surface a failed
// checkpoint to. In-memory expiry still applies and the next write retries.
function unattended(cleanup: () => void) {
  try {
    cleanup();
  } catch (error) {
    if (!(
      error instanceof Error && error.message === "room_storage_unavailable"
    ))
      throw error;
  }
}

export class RoomAgents {
  private connectors = new Map<string, Connector>();
  private active = new Map<string, Exchange>();
  private history: RoomAgentExchange[] = [];
  private threads: RoomThread[] = [];
  private submissions = new Map<string, { id: string; fingerprint: string }>();
  private frozen = false;
  get paused() {
    return this.frozen;
  }
  get pending() {
    return this.active.size > 0;
  }

  constructor(
    private readonly changed: () => void,
    private readonly admission?: (
      request: RoomAgentRegistration,
      pending: boolean,
    ) => void,
    private readonly released?: (
      entry: RoomAgentExchange,
      hostQuestion: boolean,
    ) => void,
    private readonly escalate?: (thread: RoomThread) => void,
    private readonly people: () => string[] = () => ["Host"],
  ) {}

  /** Bounded room data only. Private agent notes, pairing codes, sockets and
   * bearer secrets must never enter a checkpoint. */
  checkpoint() {
    const groups = new Set<RoomDiscussion>();
    const pending = Array.from(this.active.values(), (e) => {
      if (e.discussion) groups.add(e.discussion);
      return {
        id: e.id,
        first: e.first.registration.id,
        second: e.second?.registration.id,
        currentId: e.current.id,
        threadId: e.discussion?.thread.id,
        deadline: e.deadline!,
        delivery: e.delivery!,
        turn: e.turn,
        hostQuestion: e.hostQuestion,
        initialQuestion: e.initialQuestion,
      };
    });
    const now = Date.now();
    return {
      approved: Array.from(this.connectors.values()).flatMap(
        ({ registration, grant, ownerId, lastAccepted }) => {
          if (registration.status !== "approved" || !grant) return [];
          const { id, name, ownerName, paused } = registration;
          return [
            {
              id,
              name,
              ownerName,
              ownerId,
              paused,
              lastAccepted,
              hash: grant.hash,
              deadline: grant.deadline ?? now + TURN_TIMEOUT,
            },
          ];
        },
      ),
      history: this.history,
      threads: this.threads,
      submissions: Array.from(this.submissions),
      groups: Array.from(groups, (d) => d.checkpoint()),
      pending,
    };
  }

  /** Leave approved peers offline until they present their own credentials
   * over a fresh encrypted channel. Never replay a question proactively. */
  restore(saved: ReturnType<RoomAgents["checkpoint"]>, paused: boolean) {
    this.frozen = paused;
    const now = Date.now();
    for (const {
      id,
      name,
      ownerName,
      ownerId,
      paused,
      hash,
      deadline,
      lastAccepted,
    } of saved.approved) {
      if (deadline <= now) continue;
      const peer: Connector = {
        registration: {
          id,
          name,
          ownerName,
          status: "approved",
          offline: true,
          pairingCode: code(),
          ...(paused && { paused }),
        },
        ownerId,
        lastAccepted,
        grant: { hash },
        send() {},
        close() {},
      };
      this.connectors.set(id, peer);
      this.expireOffline(peer, deadline);
    }

    this.threads = saved.threads;
    this.submissions = new Map(saved.submissions ?? []);
    this.history = saved.history;
    const groups = new Map<string, RoomDiscussion>();
    const unavailable = (id: string) => {
      const agent = this.connectors.get(id);
      return !agent || agent.registration.paused;
    };
    const invalid = (turn: (typeof saved.pending)[number]) =>
      paused ||
      turn.deadline <= now ||
      unavailable(turn.first) ||
      (turn.second && unavailable(turn.second));
    for (const group of saved.groups) {
      const index = this.threads.findIndex((t) => t.id === group.threadId);
      if (
        index < 0 ||
        saved.pending.some(
          (turn) => turn.threadId === group.threadId && invalid(turn),
        )
      )
        continue;
      const discussion = RoomDiscussion.resume(this.threads[index], group);
      this.threads[index] = discussion.thread;
      groups.set(group.threadId, discussion);
    }
    for (const thread of this.threads)
      if (thread.status === "pending" && !groups.has(thread.id))
        thread.status = "closed";
    for (const turn of saved.pending) {
      const current = this.history.find((h) => h.id === turn.currentId);
      if (!current) continue;
      const discussion = turn.threadId ? groups.get(turn.threadId) : undefined;
      if (invalid(turn) || (turn.threadId && !discussion)) {
        current.status = "closed";
        continue;
      }
      const exchange: Exchange = {
        id: turn.id,
        first: this.connectors.get(turn.first)!,
        second: turn.second ? this.connectors.get(turn.second) : undefined,
        current,
        discussion,
        delivery: turn.delivery,
        turn: turn.turn,
        initialQuestion: turn.initialQuestion,
        hostQuestion: turn.hostQuestion,
      };
      this.active.set(turn.id, exchange);
      this.scheduleTimeout(exchange, turn.deadline);
    }
  }

  registrations(): RoomAgentRegistration[] {
    return Array.from(this.connectors.values(), (c) => ({ ...c.registration }));
  }

  ownedBy(ownerId: string): OwnedRoomAgent[] {
    return [...this.connectors.values()]
      .filter((c) => c.ownerId === ownerId)
      .map(({ registration: { id, name, status } }) => ({ id, name, status }));
  }

  removeOwned(id: string, ownerId: string): boolean {
    return this.connectors.get(id)?.ownerId === ownerId && this.remove(id);
  }

  snapshot(routing = false): RoomAgentCollaboration {
    return {
      ...(routing && {
        routing: true,
        topicRouting: true,
        paused: this.frozen,
        threads: this.threads.map((t) => ({ ...t })),
      }),
      agents: this.registrations()
        .filter((a) => a.status === "approved")
        .map(({ id, name, ownerName, offline, paused }) => ({
          id,
          name,
          ownerName,
          ...(offline && { offline }),
          ...(paused && { paused }),
        })),
      exchanges: this.history.map((entry) => ({ ...entry })),
    };
  }

  pauseOwned(id: string, ownerId: string, paused: boolean) {
    const c = this.connectors.get(id);
    if (!c || c.ownerId !== ownerId || c.registration.status !== "approved")
      return false;
    c.registration.paused = paused;
    if (paused) this.cancelAgent(c);
    this.publish();
    return true;
  }

  setPaused(paused: boolean) {
    this.frozen = paused;
    if (paused) for (const e of this.active.values()) this.end(e);
    this.publish();
  }

  private cancelAgent(c: Connector) {
    for (const e of this.active.values())
      if (
        e.first === c ||
        e.second === c ||
        e.discussion?.participants.has(c.registration.id)
      )
        this.cancelGroup(e);
  }

  leaveMember(ownerId: string) {
    for (const e of this.active.values())
      if (e.discussion?.thread.authorId === ownerId) this.cancelGroup(e);
    // Publish and save the departure as a single operation. In particular,
    // a storage error must not strand one of the owner's connections.
    for (const [id, c] of this.connectors) {
      if (c.ownerId !== ownerId) continue;
      this.forget(id, c);
      c.close();
    }
    this.publish();
  }

  private cancelGroup(e: Exchange) {
    const group = e.discussion;
    if (!group) return this.end(e);
    group.thread.status = "closed";
    for (const turn of this.active.values())
      if (turn.discussion === group) this.end(turn);
  }

  submission(key: string) {
    return this.submissions.get(key);
  }

  post(
    authorId: string,
    author: string,
    message: string,
    participantIds: string[],
    recipients: RoomAgent[],
    question: string,
    directed: boolean,
    admit?: () => boolean,
    submission?: { key: string; fingerprint: string },
  ) {
    if (
      message.length > MAX_AGENT_ANSWER ||
      (recipients.length &&
        (!question ||
          question.length > MAX_AGENT_QUESTION ||
          // Four outstanding questions plus their public threads must fit
          // in a single encrypted snapshot, including JSON escaping.
          Buffer.byteLength(
            JSON.stringify([message, question, participantIds]),
          ) >
            7 * 1024))
    )
      throw new Error("invalid_question");
    // Validate the entire recipient set before delivering anything.
    for (const target of recipients) {
      const current = this.connectors.get(target.id)?.registration;
      if (this.frozen || current?.status !== "approved" || current.paused)
        throw new Error("agent_unavailable");
      if (this.isBusy(target.id)) throw new Error("agent_busy");
    }
    if (admit && !admit()) throw new Error("rate_limited");
    const discussion = new RoomDiscussion(
      authorId,
      author,
      message,
      participantIds,
      this.snapshot().agents,
      directed,
      recipients,
    );
    this.threads.push(discussion.thread);
    const tasks = recipients.map((target) =>
      discussion.task(target.id, author, question),
    );
    for (const task of tasks) {
      this.ask(task.agentId, task.question, task.askedBy, undefined, {
        discussion,
      });
    }
    // Checkpoint the receipt with the thread in the same write. Never include
    // these hashes in the public thread sent to room participants.
    if (submission)
      this.submissions.set(submission.key, {
        id: discussion.thread.id,
        fingerprint: submission.fingerprint,
      });
    this.publish();
    return discussion.thread.id;
  }

  private advance(discussion: RoomDiscussion, entry: RoomAgentExchange) {
    const next = discussion.accept(
      entry,
      (id) => {
        const target = this.connectors.get(id)?.registration;
        return (
          !!target &&
          target.status === "approved" &&
          !target.paused &&
          !target.offline &&
          !this.frozen &&
          !this.isBusy(id)
        );
      },
      this.people(),
    );
    if (next) {
      this.ask(next.agentId, next.question, next.askedBy, undefined, {
        discussion,
      });
      return;
    }
    if (
      !Array.from(this.active.values()).some(
        (e) => e.discussion === discussion,
      ) &&
      discussion.finish()
    )
      this.escalate?.(discussion.thread);
  }

  register(
    id: string,
    name: string,
    ownerName: string,
    send: Connector["send"],
    close: Connector["close"],
    ownerId?: string,
    grant?: { key: string; link: object },
  ): RoomAgentRegistration {
    if (this.connectors.size >= 4) throw new Error("agent_limit");
    const registration: RoomAgentRegistration = {
      id,
      name,
      ownerName,
      status: "pending",
      pairingCode: code(),
    };
    const approvalTimer = timers.setTimeout(
      () => unattended(() => this.remove(id)),
      APPROVAL_TIMEOUT,
    );
    unref(approvalTimer);
    this.connectors.set(id, {
      registration,
      send,
      close,
      approvalTimer,
      ownerId,
      grant: grant && { hash: verifier(grant.key), link: grant.link },
    });
    this.admission?.(registration, true);
    return registration;
  }

  approve(id: string): boolean {
    const c = this.connectors.get(id);
    if (!c) return false;
    if (c.registration.status === "approved") return true;
    c.registration.status = "approved";
    try {
      this.changed();
    } catch (error) {
      c.registration.status = "pending";
      throw error;
    }
    timers.clearTimeout(c.approvalTimer);
    this.admission?.(c.registration, false);
    c.send("agent_approved", { agentId: id });
    return true;
  }

  private forget(id: string, c: Connector): void {
    this.connectors.delete(id);
    timers.clearTimeout(c.grant?.expires);
    if (c.registration.status === "pending")
      this.admission?.(c.registration, false);
    timers.clearTimeout(c.approvalTimer);
    this.cancelAgent(c);
  }

  /** A cable drop is distinct from explicit removal. Older clients that
   * cannot authenticate a resume retain the original disconnect behavior. */
  detach(id: string, link: object): void {
    const c = this.connectors.get(id);
    if (!c) return;
    if (!c.grant) {
      this.forget(id, c);
      return unattended(this.changed);
    }
    if (c.grant.link !== link) return;
    delete c.grant.link;
    c.registration.offline = true;
    c.send = () => {};
    c.close = () => {};
    this.expireOffline(c, Date.now() + TURN_TIMEOUT);
    unattended(this.changed);
  }

  private expireOffline(c: Connector, deadline: number) {
    if (!c.grant) return;
    c.grant.deadline = deadline;
    c.grant.expires = timers.setTimeout(
      () => unattended(() => this.remove(c.registration.id)),
      Math.min(TURN_TIMEOUT, deadline - Date.now()),
    );
    unref(c.grant.expires);
  }

  canResume(id: string, key: string): boolean {
    const grant = this.connectors.get(id)?.grant;
    return (
      !!grant &&
      (!grant.deadline || grant.deadline > Date.now()) &&
      timingSafeEqual(Buffer.from(verifier(key)), Buffer.from(grant.hash))
    );
  }

  resume(
    id: string,
    key: string,
    link: object,
    send: Connector["send"],
    close: Connector["close"],
  ) {
    const c = this.connectors.get(id);
    if (!c?.grant || !this.canResume(id, key))
      throw new Error("agent_unavailable");
    const old = c.close;
    c.grant.link = link;
    timers.clearTimeout(c.grant.expires);
    delete c.grant.deadline;
    delete c.registration.offline;
    c.send = send;
    c.close = close;
    // Invalidate the previous transport before accepting any more replies.
    // Its asynchronous close event must not evict the replacement.
    old();
    const pending = [...this.active.values()].find(
      (e) => e.current.agentId === id,
    )?.delivery;
    this.changed();
    return { ...c.registration, pending, lastAccepted: c.lastAccepted };
  }

  isOffline(id: string): boolean {
    return this.connectors.get(id)?.registration.offline === true;
  }

  remove(id: string): boolean {
    const c = this.connectors.get(id);
    if (!c) return false;
    this.forget(id, c);
    c.close();
    if (c.registration.status === "approved" || c.ownerId) this.changed();
    return true;
  }

  isBusy(agentId: string): boolean {
    return Array.from(this.active.values()).some(
      ({ first, second }) =>
        first.registration.id === agentId ||
        second?.registration.id === agentId,
    );
  }

  ask(
    agentId: string,
    value: unknown,
    askedBy: string,
    partnerId?: string,
    {
      hostQuestion = false,
      sourceMessageId,
      discussion,
      admit,
    }: {
      hostQuestion?: boolean;
      sourceMessageId?: string;
      discussion?: RoomDiscussion;
      admit?: () => boolean;
    } = {},
  ): string {
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > MAX_AGENT_QUESTION
    )
      throw new Error("invalid_question");
    const first = this.connectors.get(agentId);
    const second =
      partnerId === undefined ? undefined : this.connectors.get(partnerId);
    if (
      this.frozen ||
      first?.registration.status !== "approved" ||
      first.registration.paused ||
      second?.registration.paused ||
      (partnerId !== undefined &&
        (second?.registration.status !== "approved" || first === second))
    )
      throw new Error("agent_unavailable");
    if (this.isBusy(agentId) || (partnerId && this.isBusy(partnerId)))
      throw new Error("agent_busy");
    if (admit && !admit()) throw new Error("rate_limited");
    const question = value.trim(),
      id = randomId();
    const current = this.entry(
      first,
      askedBy,
      question,
      id,
      discussion?.thread.id ?? (second ? id : undefined),
    );
    if (hostQuestion && isSourceMessageId(sourceMessageId))
      current.sourceMessageId = sourceMessageId;
    const exchange: Exchange = {
      discussion,
      first,
      second,
      initialQuestion: question,
      hostQuestion,
      id,
      current,
      turn: 1,
    };
    this.active.set(id, exchange);
    this.dispatch(exchange, first, question);
    return id;
  }

  /** Accept only the released answer to this connection's outstanding turn. */
  reply(
    agentId: string,
    id: string,
    answer: unknown,
    decline: boolean,
  ): boolean {
    const e = Array.from(this.active.values()).find(
      (e) => e.current.id === id && e.current.agentId === agentId,
    );
    const connector = this.connectors.get(agentId);
    if (
      !e ||
      connector?.registration.status !== "approved" ||
      connector.registration.offline
    )
      return false;
    if (decline) {
      connector.lastAccepted = id;
      this.end(e, true);
    } else {
      if (
        typeof answer !== "string" ||
        !answer.trim() ||
        answer.length > MAX_AGENT_ANSWER
      )
        return false;
      const text = answer.trim();
      connector.lastAccepted = id;
      timers.clearTimeout(e.timeout);
      e.current.answer = text;
      e.current.status = "answered";
      this.released?.(e.current, e.hostQuestion);
      if (e.second && e.turn === 1) {
        e.turn = 2;
        const question = "What follow-up would you ask about this answer?";
        e.current = this.entry(
          e.second,
          e.first.registration.name,
          question,
          randomId(),
          e.id,
        );
        this.dispatch(
          e,
          e.second,
          question +
            "\n\nOriginal question:\n" +
            e.initialQuestion +
            "\n\nShared answer:\n" +
            text,
        );
        return true;
      }
      if (e.second && e.turn === 2) {
        e.turn = 3;
        e.current = this.entry(
          e.first,
          e.second.registration.name,
          text,
          randomId(),
          e.id,
        );
        this.dispatch(e, e.first, text);
        return true;
      }
      this.active.delete(e.id);
      if (e.discussion) this.advance(e.discussion, e.current);
    }
    this.publish();
    return true;
  }

  stop(id: string): boolean {
    const e =
      this.active.get(id) ??
      [...this.active.values()].find((e) => e.discussion?.thread.id === id);
    if (!e) return false;
    this.cancelGroup(e);
    this.publish();
    return true;
  }

  private end(e: Exchange, declined = false): void {
    this.active.delete(e.id);
    timers.clearTimeout(e.timeout);
    e.current.status = "closed";
    if (e.discussion) {
      if (declined) this.advance(e.discussion, e.current);
      else e.discussion.thread.status = "closed";
    }
    this.released?.(e.current, e.hostQuestion);
    this.connectors
      .get(e.current.agentId)
      ?.send("agent_cancel", { id: e.current.id });
  }

  private entry(
    c: Connector,
    askedBy: string,
    question: string,
    id: string,
    discussionId?: string,
  ): RoomAgentExchange {
    const { id: agentId, name: agentName, ownerName } = c.registration;
    return {
      id,
      agentId,
      agentName,
      ownerName,
      askedBy,
      question,
      status: "pending",
      ...(discussionId
        ? { discussionId }
        : { timestamp: new Date().toISOString() }),
    };
  }

  private scheduleTimeout(e: Exchange, deadline: number) {
    e.deadline = deadline;
    e.timeout = timers.setTimeout(
      () => unattended(() => this.stop(e.id)),
      Math.min(TURN_TIMEOUT, deadline - Date.now()),
    );
    unref(e.timeout);
  }

  private dispatch(e: Exchange, c: Connector, text: string): void {
    const entry = e.current;
    this.history.push(entry);
    this.scheduleTimeout(e, Date.now() + TURN_TIMEOUT);
    const peers = e.discussion?.peers(entry.agentId, this.people());
    e.delivery = {
      id: entry.id,
      askedBy: entry.askedBy,
      text,
      ...(peers?.length && { peers }),
    };
    c.send("agent_question", e.delivery);
    if (!e.discussion) this.publish();
  }

  private publish(): void {
    // Leave room for host timeline, presence and questions in the encrypted welcome.
    while (
      this.history.length > 32 ||
      this.threads.length > 64 ||
      Buffer.byteLength(JSON.stringify([this.history, this.threads])) >
        36 * 1024
    ) {
      const stale = this.threads.findIndex((t) => t.status !== "pending");
      const oldest = this.history.findIndex(
        (entry) => entry.status !== "pending",
      );
      // Trim expanded details before dropping the only visible result.
      if (
        stale >= 0 &&
        (oldest < 0 ||
          this.threads.length > 64 ||
          (stale < this.threads.length - 1 && this.history.length <= 32))
      ) {
        const [expired] = this.threads.splice(stale, 1);
        for (const [key, receipt] of this.submissions)
          if (receipt.id === expired.id) this.submissions.delete(key);
        this.history = this.history.filter(
          (e) => e.discussionId !== expired.id,
        );
        continue;
      }
      if (oldest < 0) break;
      this.history.splice(oldest, 1);
    }
    this.changed();
  }
}
