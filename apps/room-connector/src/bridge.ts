import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { once, EventEmitter } from "node:events";
import {
  connectAgentChannel,
  parseAgentInvitation,
} from "../../relay-web/src/agent-channel.js";
import { MAX_AGENT_ANSWER } from "../../relay-web/shared/room-agents.js";
import {
  startApprovalPanel,
  type PanelActions,
  type PanelQuestion,
  type PanelState,
} from "../panel/server.js";
import { openOwnerBrowser } from "./browser.js";

const MAX_RETAINED_TURNS = 48;
const isOutstanding = (q: PanelQuestion) =>
  q.status === "pending" || q.status === "sending";
const MAX_PENDING = 4;
const PAIRING_LIFETIME = 10 * 60_000;
const validName = (value: string) =>
  value.trim().length > 0 &&
  value.length <= 40 &&
  !/[\u0000-\u001f\u007f]/u.test(value);

function invitation(url: string) {
  try {
    return parseAgentInvitation(url, new URL(url).origin);
  } catch {
    // Even malformed invitations may contain secrets. Never echo one in an error.
    throw new Error("Invalid encrypted room invitation.");
  }
}

type Dependencies = {
  panel: typeof startApprovalPanel;
  openBrowser: typeof openOwnerBrowser;
  channel: typeof connectAgentChannel;
};
type Panel = Awaited<ReturnType<Dependencies["panel"]>>;
type Channel = Awaited<ReturnType<Dependencies["channel"]>>;

class Binding {
  readonly handle = randomBytes(32).toString("base64url");
  readonly state: PanelState = {
    status: "idle",
    sessionCode: randomInt(1_000_000).toString().padStart(6, "0"),
    questions: [],
  };
  panel?: Panel;
  private channel?: Channel;
  private readonly controller = new AbortController();
  private readonly changes = new EventEmitter();
  private readonly delivered = new Set<string>();
  private waiting = false;
  private expiry = setTimeout(
    () => this.disconnect(),
    PAIRING_LIFETIME,
  ).unref();

  constructor(private readonly deps: Dependencies) {}

  actions(): PanelActions {
    return {
      state: () => structuredClone(this.state),
      preview: (url) => ({ relay: invitation(url).relay }),
      connect: (input) => this.connect(input),
      release: (id, text, proposed) => this.release(id, text, proposed),
      decline: (id) => this.release(id),
      disconnect: async () => this.disconnect(),
    };
  }

  private async connect(input: Parameters<PanelActions["connect"]>[0]) {
    const invite = invitation(input.inviteUrl);
    if (
      this.state.status !== "idle" ||
      input.relay !== invite.relay ||
      !validName(input.agentName) ||
      !validName(input.ownerName)
    )
      throw new Error(
        "Check the agent name, owner and relay before connecting.",
      );
    this.state.status = "connecting";
    this.state.agentName = input.agentName.trim();
    this.state.ownerName = input.ownerName.trim();
    try {
      const channel = await this.deps.channel(
        invite,
        this.state.agentName,
        this.state.ownerName,
        {
          welcome: (room, pairingCode) => {
            if (this.state.status !== "connecting") return;
            Object.assign(this.state, { status: "pending", room, pairingCode });
          },
          approve: () => {
            if (this.state.status !== "pending") return;
            this.state.status = "approved";
            delete this.state.pairingCode;
            clearTimeout(this.expiry);
          },
          question: (id, text, askedBy) => {
            if (
              this.state.status !== "approved" ||
              this.state.questions.some((q) => q.id === id)
            )
              return;
            const questions = this.state.questions;
            if (questions.filter(isOutstanding).length >= MAX_PENDING) {
              this.disconnect();
              return;
            }
            if (questions.length >= MAX_RETAINED_TURNS) {
              // The pending bound leaves at least one settled turn to evict.
              const oldestSettled = questions.findIndex(
                (q) => !isOutstanding(q),
              );
              const [removed] = questions.splice(oldestSettled, 1);
              this.delivered.delete(removed.id);
            }
            questions.push({ id, text, askedBy, status: "pending" });
            this.changes.emit("change");
          },
          cancel: (id) => {
            const question = this.state.questions.find((q) => q.id === id);
            if (
              question?.status === "pending" ||
              question?.status === "sending"
            ) {
              question.status = "closed";
              delete question.proposal;
              this.changes.emit("change");
            }
          },
          disconnect: () => this.disconnect(),
        },
        this.controller.signal,
      );
      if (!this.controller.signal.aborted) this.channel = channel;
    } catch {
      this.disconnect();
      throw new Error(
        "Could not connect to this room. Start a new connection to try again.",
      );
    }
  }

  disconnect() {
    if (this.state.status === "disconnected") return;
    this.state.status = "disconnected";
    clearTimeout(this.expiry);
    delete this.state.pairingCode;
    this.channel = undefined;
    for (const q of this.state.questions) {
      if (q.status === "sending") q.status = "unconfirmed";
      else if (q.status === "pending") q.status = "closed";
      delete q.proposal;
    }
    this.delivered.clear();
    this.controller.abort();
    this.changes.emit("change");
  }

  async dispose() {
    this.disconnect();
    await this.panel?.close();
    this.panel = undefined;
  }

  async openControls() {
    if (!this.panel || this.state.status === "disconnected")
      throw new Error("Room controls are unavailable for this connection.");
    await this.deps.openBrowser(this.panel.url);
  }

  private nextQuestion() {
    if (this.state.status !== "approved") return null;
    const q = this.state.questions.find(
      (turn) => turn.status === "pending" && !turn.proposal,
    );
    if (q) {
      this.delivered.add(q.id);
      return { id: q.id, askedBy: q.askedBy, text: q.text };
    }
    return null;
  }

  async question(waitSeconds: number, signal: AbortSignal) {
    signal.throwIfAborted();
    let question = this.nextQuestion();
    if (!question && waitSeconds > 0 && this.state.status === "approved") {
      if (this.waiting)
        throw new Error("A question request is already waiting.");
      this.waiting = true;
      const wait = AbortSignal.any([
        signal,
        AbortSignal.timeout(waitSeconds * 1000),
      ]);
      try {
        await once(this.changes, "change", { signal: wait });
      } catch {
        if (signal.aborted) throw new Error("Question request cancelled.");
      } finally {
        this.waiting = false;
      }
      question = this.nextQuestion();
    }
    return { status: this.state.status, question };
  }

  private validAnswer(value: string) {
    if (!value.trim() || value.length > MAX_AGENT_ANSWER)
      throw new Error("Reply must contain 1–3,072 characters.");
    if (
      value.includes(this.handle) ||
      (this.panel && value.includes(this.panel.url))
    )
      throw new Error(
        "A room control credential cannot be included in an answer.",
      );
  }

  propose(id: string, text: string) {
    this.validAnswer(text);
    const q = this.state.questions.find((turn) => turn.id === id);
    if (
      this.state.status !== "approved" ||
      q?.status !== "pending" ||
      !this.delivered.has(id)
    )
      throw new Error("This question is unavailable.");
    if (q.proposal && q.proposal !== text.trim())
      throw new Error(
        "The owner is already reviewing a draft for this question.",
      );
    q.proposal = text.trim();
    return { status: "awaiting_owner_review" };
  }

  private async release(id: string, text?: string, proposed?: string) {
    const q = this.state.questions.find((turn) => turn.id === id);
    if (
      this.state.status !== "approved" ||
      !this.channel ||
      q?.status !== "pending"
    )
      throw new Error("This question is unavailable.");
    if (text !== undefined) {
      this.validAnswer(text);
      if (!q.proposal || q.proposal !== proposed)
        throw new Error("The draft has changed. Review it again.");
    }
    q.status = "sending";
    const channel = this.channel;
    let receipt: Awaited<ReturnType<Channel["release"]>> = "unconfirmed";
    try {
      receipt = await channel.release(id, text?.trim());
    } finally {
      if (receipt === "accepted") {
        q.status = text === undefined ? "declined" : "answered";
        if (text !== undefined) q.answer = text.trim();
      } else if (receipt === "rejected") q.status = "closed";
      else if ((q as PanelQuestion).status === "sending")
        q.status = "unconfirmed";
      delete q.proposal;
      this.changes.emit("change");
    }
  }
}

export class RoomBridge {
  private active?: Binding;
  constructor(
    private readonly deps: Dependencies = {
      panel: startApprovalPanel,
      openBrowser: openOwnerBrowser,
      channel: connectAgentChannel,
    },
  ) {}

  async start() {
    const previous = this.active;
    if (previous && previous.state.status !== "disconnected")
      throw new Error(
        "This connector already has an active chat. Use that chat’s handle or disconnect in the owner’s local controls.",
      );
    // Reserve synchronously: two native chats may call the same plugin process.
    const binding = new Binding(this.deps);
    this.active = binding;
    try {
      await previous?.dispose();
      binding.panel = await this.deps.panel(binding.actions());
      if (this.active !== binding || binding.state.status !== "idle")
        throw new Error("Connection cancelled.");
      await binding.openControls();
      return {
        connection: binding.handle,
        sessionCode: binding.state.sessionCode,
      };
    } catch {
      if (this.active === binding) this.active = undefined;
      await binding.dispose();
      throw new Error(
        "Could not open the owner’s local room controls. Use the connector on the computer running your desktop browser.",
      );
    }
  }

  private binding(handle: string) {
    const active = this.active;
    const candidate = Buffer.from(handle);
    if (
      !active ||
      candidate.length !== active.handle.length ||
      !timingSafeEqual(candidate, Buffer.from(active.handle))
    )
      throw new Error("Unknown room connection for this chat.");
    return active;
  }

  async open(handle: string) {
    await this.binding(handle).openControls();
    return { status: "controls_opened" };
  }
  status(handle: string) {
    const state = this.binding(handle).state;
    return {
      status: state.status,
      turns: state.questions.map((q) => ({
        id: q.id,
        status:
          q.status === "pending" && q.proposal
            ? "awaiting_owner_review"
            : q.status,
      })),
    };
  }
  question(handle: string, seconds: number, signal: AbortSignal) {
    return this.binding(handle).question(seconds, signal);
  }
  propose(handle: string, id: string, text: string) {
    return this.binding(handle).propose(id, text);
  }
  async leave(handle: string) {
    const binding = this.binding(handle);
    this.active = undefined;
    await binding.dispose();
    return { status: "disconnected" };
  }
  async close() {
    const active = this.active;
    this.active = undefined;
    await active?.dispose();
  }
}
