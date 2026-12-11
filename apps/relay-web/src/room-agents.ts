import { randomBytes, randomInt } from "node:crypto";
import timers from "node:timers";
import {
  MAX_AGENT_ANSWER,
  MAX_AGENT_QUESTION,
  type RoomAgentExchange,
  type OwnedRoomAgent,
  type RoomAgentRegistration,
  type RoomAgentCollaboration,
} from "../shared/room-agents.js";

type Connector = {
  ownerId?: string;
  registration: RoomAgentRegistration;
  send(kind: string, payload: unknown): void;
  close(): void;
  approvalTimer: ReturnType<typeof timers.setTimeout>;
};

type Exchange = {
  first: Connector;
  second?: Connector;
  // Exactly one turn is outstanding at a time. Both connectors are reserved.
  initialQuestion: string;
  hostQuestion: boolean;
  id: string;
  turn: 1 | 2 | 3;
  current: RoomAgentExchange;
  timeout?: ReturnType<typeof timers.setTimeout>;
};

const randomId = () => randomBytes(16).toString("base64url");
const APPROVAL_TIMEOUT = 5 * 60_000;
// The owner may need to answer after a weekend. An approved agent can have
// only one open discussion, and either end can close it earlier.
const TURN_TIMEOUT = 7 * 24 * 60 * 60_000;

export class RoomAgents {
  private connectors = new Map<string, Connector>();
  private active = new Map<string, Exchange>();
  private history: RoomAgentExchange[] = [];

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
  ) {}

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

  snapshot(): RoomAgentCollaboration {
    return {
      agents: this.registrations()
        .filter((a) => a.status === "approved")
        .map(({ id, name, ownerName }) => ({ id, name, ownerName })),
      exchanges: this.history.map((entry) => ({ ...entry })),
    };
  }

  register(
    id: string,
    name: string,
    ownerName: string,
    send: Connector["send"],
    close: Connector["close"],
    ownerId?: string,
  ): RoomAgentRegistration {
    if (this.connectors.size >= 4) throw new Error("agent_limit");
    const registration: RoomAgentRegistration = {
      id,
      name,
      ownerName,
      status: "pending",
      pairingCode: randomInt(1_000_000).toString().padStart(6, "0"),
    };
    const approvalTimer = timers.setTimeout(
      () => this.remove(id),
      APPROVAL_TIMEOUT,
    );
    this.connectors.set(id, {
      registration,
      send,
      close,
      approvalTimer,
      ownerId,
    });
    this.admission?.(registration, true);
    return registration;
  }

  approve(id: string): boolean {
    const c = this.connectors.get(id);
    if (!c) return false;
    if (c.registration.status === "approved") return true;
    timers.clearTimeout(c.approvalTimer);
    this.admission?.(c.registration, false);
    c.registration.status = "approved";
    c.send("agent_approved", { agentId: id });
    this.changed();
    return true;
  }

  disconnect(id: string): void {
    const c = this.connectors.get(id);
    if (!c) return;
    this.connectors.delete(id);
    if (c.registration.status === "pending")
      this.admission?.(c.registration, false);
    timers.clearTimeout(c.approvalTimer);
    for (const exchange of this.active.values()) {
      if (exchange.first === c || exchange.second === c) this.end(exchange);
    }
    if (c.registration.status === "approved" || c.ownerId) this.changed();
  }

  remove(id: string): boolean {
    const c = this.connectors.get(id);
    if (!c) return false;
    this.disconnect(id);
    c.close();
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
    hostQuestion = false,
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
      first?.registration.status !== "approved" ||
      (partnerId !== undefined &&
        (second?.registration.status !== "approved" || first === second))
    )
      throw new Error("agent_unavailable");
    if (this.isBusy(agentId) || (partnerId && this.isBusy(partnerId)))
      throw new Error("agent_busy");
    const question = value.trim(),
      id = randomId();
    const current = this.entry(
      first,
      askedBy,
      question,
      id,
      second ? id : undefined,
    );
    const exchange: Exchange = {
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
    if (!e || this.connectors.get(agentId)?.registration.status !== "approved")
      return false;
    if (decline) {
      this.end(e);
    } else {
      if (
        typeof answer !== "string" ||
        !answer.trim() ||
        answer.length > MAX_AGENT_ANSWER
      )
        return false;
      const text = answer.trim();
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
    }
    this.publish();
    return true;
  }

  stop(id: string): boolean {
    const e = this.active.get(id);
    if (!e) return false;
    this.end(e);
    this.publish();
    return true;
  }

  private end(e: Exchange): void {
    this.active.delete(e.id);
    timers.clearTimeout(e.timeout);
    e.current.status = "closed";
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
      ...(discussionId && { discussionId }),
    };
  }

  private dispatch(e: Exchange, c: Connector, text: string): void {
    const entry = e.current;
    this.history.push(entry);
    e.timeout = timers.setTimeout(() => this.stop(e.id), TURN_TIMEOUT);
    c.send("agent_question", { id: entry.id, askedBy: entry.askedBy, text });
    this.publish();
  }

  private publish(): void {
    // Leave room for host timeline, presence and questions in the encrypted welcome.
    while (
      this.history.length > 32 ||
      Buffer.byteLength(JSON.stringify(this.history)) > 28 * 1024
    ) {
      const oldest = this.history.findIndex(
        (entry) => entry.status !== "pending",
      );
      if (oldest < 0) break;
      this.history.splice(oldest, 1);
    }
    this.changed();
  }
}
