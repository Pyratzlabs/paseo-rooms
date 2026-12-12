import timers from "node:timers";
import { privateRoomTurns } from "./public-events.js";
import { MAX_AGENT_QUESTION } from "../shared/room-agents.js";
import type { StreamHandler, subscribeAgent } from "./paseo.js";

export const agentNameKey = (name: string) =>
  name.normalize("NFC").toLowerCase();

type Destination = {
  id: string;
  ask: (question: string, sourceMessageId?: string) => void;
};
type Turn = {
  id?: string;
  started: string;
  messageId?: string;
  lastTimelineSeq?: number;
  // null means that this message exceeded the limit and its tail is ineligible.
  text: string | null;
  eligible: Set<string>;
};

// One observer across every room sharing the same Paseo agent. It consumes only
// new stream frames; snapshots, connector replies and room history never enter it.
export class HostAgentQuestions {
  private turn?: Turn;
  private seen = new Set<string>();
  private unsubscribe?: () => void;
  private retry?: ReturnType<typeof timers.setTimeout>;
  private generation = 0;
  private delay = 1000;

  constructor(
    private readonly agentId: string,
    private readonly subscribe: typeof subscribeAgent,
    private readonly approvedIds: () => Set<string>,
    private readonly resolve: (name: string) => Destination | undefined,
  ) {}

  start() {
    const generation = ++this.generation;
    const privateTurn = privateRoomTurns(this.agentId);
    const deliver: StreamHandler = (record) => {
      if (this.generation !== generation) return;
      if (record.event.type === "error") this.reconnect();
      else if (privateTurn(record.event)) {
        // The originating room owns delivery, including a leading @name.
        // Never start a second exchange in some other room on this chat.
        if (record.event.type !== "turn_started") this.turn = undefined;
        else this.observe(record);
      } else this.observe(record);
    };
    void this.subscribe(this.agentId, deliver).then(
      (unsubscribe) => {
        if (this.generation !== generation) unsubscribe();
        else {
          this.unsubscribe = unsubscribe;
          this.delay = 1000;
        }
      },
      () => {
        if (this.generation === generation) this.reconnect();
      },
    );
  }

  stop() {
    this.generation++;
    this.turn = undefined;
    timers.clearTimeout(this.retry);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  private reconnect() {
    this.stop();
    this.retry = timers.setTimeout(() => this.start(), this.delay);
    this.delay = Math.min(30_000, this.delay * 2);
  }

  private observe(record: Parameters<StreamHandler>[0]) {
    const { event, timestamp } = record;
    switch (event.type) {
      case "replacement":
      case "rewind":
      case "subscription_restored":
      case "turn_failed":
      case "turn_canceled":
      case "thread_started":
        this.turn = undefined;
        return;
      case "turn_started":
        this.turn = {
          id: event.turnId,
          started: timestamp ?? "",
          text: "",
          eligible: this.approvedIds(),
        };
        return;
    }
    const turn = this.turn;
    if (!turn) return;
    if (
      "turnId" in event &&
      event.turnId &&
      turn.id &&
      event.turnId !== turn.id
    )
      return;
    if (event.type === "timeline") {
      const seq = "seq" in record ? record.seq : undefined;
      if (seq !== undefined) {
        if (turn.lastTimelineSeq !== undefined && seq <= turn.lastTimelineSeq)
          return;
        turn.lastTimelineSeq = seq;
      }
      const item = event.item;
      if (item.type !== "assistant_message") {
        turn.text = "";
        turn.messageId = undefined;
        return;
      }
      if (item.messageId && item.messageId !== turn.messageId) {
        turn.text = "";
        turn.messageId = item.messageId;
      }
      if (turn.text !== null) {
        turn.text =
          turn.text.length + item.text.length <= MAX_AGENT_QUESTION + 48
            ? turn.text + item.text
            : null;
      }
      return;
    }
    if (event.type !== "turn_completed") return;
    this.turn = undefined;
    // A single leading address selects the recipient. The message itself
    // can span lines and need not be phrased as a question.
    const match = turn.text
      ?.trim()
      .match(/^@([^@,:\r\n]{1,40})[,:]\s+([^@]+)$/u);
    if (!match || match[2].length > MAX_AGENT_QUESTION) return;
    const identity =
      turn.id ??
      event.turnId ??
      turn.messageId ??
      JSON.stringify([turn.started, timestamp, match[0]]);
    if (this.seen.has(identity)) return;
    this.seen.add(identity);
    if (this.seen.size > 256)
      this.seen.delete(this.seen.values().next().value!);
    const recipient = this.resolve(agentNameKey(match[1].trim()));
    if (recipient && turn.eligible.has(recipient.id))
      recipient.ask(match[2], turn.messageId);
  }
}
