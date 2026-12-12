import { mentionsParticipant } from "../../shared/room-mentions.js";
import type { RoomAgentCollaboration } from "../../shared/room-agents.js";
import type {
  RoomParticipant,
  RoomQuestion,
  StreamEvent,
  TimelineItem,
} from "./api.js";
import { projectTimeline, type DisplayItem } from "./timeline.js";
import { readingPoint, type ReadingPoint } from "./room-catch-up.js";

export type RoomNotice = {
  key: string;
  label: string;
  destination:
    "message" | "question" | "exchange" | "brief" | "thread" | "reply";
  itemId: string;
  agentId?: string;
};

/** A browser follows its own request receipts; a display name is only used for explicit mentions. */
export class RoomAttention {
  name = "";
  selfId?: string;
  presenceId?: string;
  roster: string[] = [];
  private seen = new Set<string>();
  private own: Set<string>;
  lastTimestamp: number | null = null;
  private collaboration?: RoomAgentCollaboration;
  private restored?: ReadingPoint;
  private assistant?: { id: string; text: string; messageId?: string };
  constructor(
    private emit: (notice: RoomNotice) => void,
    own: string[],
    private save: (ids: string[]) => void,
  ) {
    this.own = new Set(own);
  }
  participants(rows: RoomParticipant[]) {
    this.roster = rows.map((r) => r.name);
  }
  position() {
    return readingPoint(this.selfId, this.lastTimestamp, this.collaboration);
  }
  restore(previous?: ReadingPoint) {
    if (previous && previous.member === this.selfId && !this.collaboration) {
      this.lastTimestamp = previous.timestamp;
      this.restored = previous;
    }
  }
  private tagged(text: string) {
    return mentionsParticipant(text, this.name, this.roster);
  }
  private remember(key: string) {
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > 256)
      this.seen.delete(this.seen.values().next().value!);
    return true;
  }
  private notify(notice: RoomNotice) {
    if (this.remember(notice.key)) this.emit(notice);
  }
  async stop(id: string, send: (id: string) => Promise<void>) {
    // The host may publish the closure before the Stop acknowledgement arrives.
    const key = "stopped:" + id;
    this.remember(key);
    try {
      await send(id);
    } catch (error) {
      this.seen.delete(key);
      throw error;
    }
  }
  briefQuestion(id: string) {
    this.notify({
      key: "brief:" + id,
      label: "Your chat brief needs your answer.",
      destination: "brief",
      itemId: id,
    });
  }
  // Only the authenticated owner's tab sees this reminder. A browser brief
  // already has an immediate reply form and must not also generate a nudge.
  remindOwner(id: string) {
    const state = this.collaboration;
    const turn = state?.exchanges.find((x) => x.id === id);
    if (
      !state ||
      turn?.status !== "pending" ||
      this.seen.has("brief:" + id) ||
      !state.ownedAgents?.some(
        (a) => a.id === turn.agentId && a.status === "approved",
      )
    )
      return;
    const thread = state.threads?.find((t) => t.id === turn.discussionId);
    this.notify({
      key: "owner:" + id,
      label: turn.agentName + " is still waiting. Check your agent’s app.",
      destination: thread ? "reply" : "exchange",
      itemId: thread?.id ?? id,
      agentId: turn.agentId,
    });
  }
  requested(id: string) {
    this.own.add(id);
    if (this.own.size > 32) this.own.delete(this.own.values().next().value!);
    this.save([...this.own]);
    if (this.collaboration) this.agents(this.collaboration, false);
  }
  agents(state: RoomAgentCollaboration, snapshot: boolean) {
    const freshJoin = snapshot && !this.collaboration;
    const restored = freshJoin ? this.restored : undefined;
    this.restored = undefined;
    this.collaboration = state;
    const threads = new Map(state.threads?.map((t) => [t.id, t]));
    for (const thread of state.threads ?? []) {
      const mine = thread.authorId === this.selfId;
      const mention = "thread:" + thread.id;
      const result = "reply:" + thread.id;
      if (freshJoin && (!restored || restored.threads.includes(thread.id)))
        this.remember(mention);
      if (
        freshJoin &&
        thread.status !== "pending" &&
        (!restored || restored.replies.includes(thread.id))
      )
        this.remember(result);
      if (
        !mine &&
        this.selfId &&
        thread.participantIds.includes(this.presenceId ?? this.selfId)
      )
        this.notify({
          key: mention,
          label: thread.author + " mentioned you.",
          destination: "thread",
          itemId: thread.id,
        });
      if (
        thread.status === "closed" &&
        mine &&
        !this.seen.has("stopped:" + thread.id)
      )
        this.notify({
          key: result,
          label: thread.conversation
            ? "Your conversation closed."
            : "Your discussion closed without an answer.",
          destination: "reply",
          itemId: thread.id,
        });
      if (
        thread.status === "answered" &&
        (mine || (!thread.conversation && this.tagged(thread.answer ?? "")))
      )
        this.notify({
          key: result,
          label: thread.conversation
            ? (thread.speaker ?? "An agent") + " replied to your message."
            : (thread.speaker ?? "An agent") +
              (mine ? " answered your question." : " mentioned you."),
          destination: "reply",
          itemId: thread.id,
        });
    }
    for (const id of this.own) {
      const turns = state.exchanges.filter(
        (e) => (e.discussionId ?? e.id) === id,
      );
      const last = turns.at(-1);
      if (!last || turns.some((turn) => turn.status === "pending")) continue;
      this.own.delete(id);
      this.save([...this.own]);
      if (last.status === "closed" && this.seen.has("stopped:" + id)) continue;
      this.notify({
        key: "result:" + id,
        label:
          last.status === "closed"
            ? "Your agent conversation has closed."
            : last.discussionId
              ? "Your agents finished their discussion."
              : last.agentName + " answered your question.",
        destination: "exchange",
        itemId: last.id,
        agentId: last.agentId,
      });
      this.remember("exchange:" + last.id + ":" + last.status);
    }
    for (const exchange of state.exchanges) {
      // Only public replies appear inline. Never alert on a relay prompt.
      // The author already receives a single completion alert for the thread.
      const thread =
        exchange.discussionId && threads.get(exchange.discussionId);
      if (
        thread &&
        (!thread.conversation ||
          exchange.status !== "answered" ||
          thread.authorId === this.selfId)
      )
        continue;
      const key = "exchange:" + exchange.id + ":" + exchange.status;
      if (
        freshJoin &&
        (!restored ||
          restored.exchanges.includes(exchange.id + ":" + exchange.status))
      ) {
        this.remember(key);
      } else if (
        (exchange.status === "pending" &&
          exchange.askedBy !== this.name &&
          this.tagged(exchange.question)) ||
        (exchange.status === "answered" && this.tagged(exchange.answer ?? ""))
      ) {
        this.notify({
          key,
          label:
            (exchange.status === "pending"
              ? exchange.askedBy
              : exchange.agentName) + " mentioned you in the agent discussion.",
          destination: "exchange",
          itemId: exchange.id,
          agentId: exchange.agentId,
        });
      }
    }
  }
  resetStream() {
    this.assistant = undefined;
  }
  history(entries: Array<{ item: TimelineItem; timestamp?: string }>) {
    const since = this.lastTimestamp;
    this.lastTimestamp ??= 0;
    this.resetStream();
    for (const [index, entry] of entries.entries()) {
      const time = Date.parse(entry.timestamp ?? "");
      if (!Number.isFinite(time)) continue;
      this.lastTimestamp = Math.max(this.lastTimestamp, time);
      if (
        since === null ||
        time <= since ||
        !this.tagged(entry.item?.text ?? "")
      )
        continue;
      const item = projectTimeline([entry], index)[0];
      if (item?.kind === "user" || item?.kind === "assistant")
        this.mention(
          item.id,
          item.text,
          item.kind === "user" ? (item.author ?? "Host") : undefined,
        );
    }
  }
  private mention(id: string, text: string, author?: string) {
    if (author !== this.name && this.tagged(text))
      this.notify({
        key: "mention:" + id,
        label: (author ?? "The agent") + " mentioned you.",
        destination: "message",
        itemId: id,
      });
  }
  question(q: RoomQuestion) {
    if (
      [
        q.title,
        q.description,
        ...(q.prompts ?? []).map((p) => p.question),
      ].some((s) => s && this.tagged(s))
    )
      this.notify({
        key: "question:" + q.id,
        label: "The agent has a question for you.",
        destination: "question",
        itemId: q.id,
      });
  }
  stream(event: StreamEvent, item: DisplayItem | null, timestamp?: string) {
    const time = Date.parse(timestamp ?? "");
    if (Number.isFinite(time))
      this.lastTimestamp = Math.max(this.lastTimestamp ?? 0, time);
    const pending = this.assistant;
    // Keep streamed mentions aligned with the bubble boundaries in appendLiveItem.
    if (
      pending &&
      (item?.kind !== "assistant" ||
        (item.messageId && item.messageId !== pending.messageId))
    ) {
      this.mention(pending.id, pending.text);
      this.resetStream();
    }
    if (item?.kind === "assistant") {
      const current = (this.assistant ??= {
        id: item.id,
        messageId: item.messageId,
        text: "",
      });
      current.text += item.text;
      return;
    }
    if (item?.kind === "user")
      this.mention(item.id, item.text, item.author ?? "Host");
    if (event.type === "permission_requested" && event.request)
      this.question(event.request);
  }
}
