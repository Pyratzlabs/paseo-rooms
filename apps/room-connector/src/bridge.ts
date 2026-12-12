import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { once, EventEmitter } from "node:events";
import {
  connectAgentChannel,
  parseAgentInvitation,
} from "../../relay-web/src/agent-channel.js";
import {
  type AgentActivity,
  MAX_AGENT_ANSWER,
} from "../../relay-web/shared/room-agents.js";
import type { ReportActivity } from "../../relay-web/shared/agent-peer.js";
import {
  startApprovalPanel,
  type PanelActions,
  type PanelQuestion,
  type PanelState,
  type RoomJoin,
} from "../panel/server.js";
import {
  createRoomResponder,
  modelRoute,
  type ModelRoute,
  MAX_ROOM_NOTES,
} from "../../relay-web/src/room-responder.js";
import { openOwnerBrowser } from "./browser.js";
import { projectSource } from "./project-source.js";
import type { LiveCodex, LiveSession } from "./live-codex.js";
import type { RoomContext } from "./room-prompt.js";
import { LiveAllowance, liveReply } from "./live-review.js";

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
  inline?: (actions: PanelActions) => void;
  channel: typeof connectAgentChannel;
  model?: ModelRoute | null;
  request?: typeof fetch;
  source?: ReturnType<typeof projectSource>;
  live?: LiveCodex;
  expectedRoom?: string;
  onDisconnect?(): void;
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

  private responder?: ReturnType<typeof createRoomResponder>;
  private session?: LiveSession;
  private readonly investigating = new Map<string, AbortController>();
  private readonly liveQueue = new Set<PanelQuestion>();
  // Keep the room context out of panel snapshots and native MCP chat calls.
  private readonly liveContext = new WeakMap<PanelQuestion, RoomContext>();
  private readonly allowance = new LiveAllowance();
  private report?: ReportActivity;
  private readonly progress = new WeakMap<PanelQuestion, AgentActivity>();
  constructor(
    private readonly deps: Dependencies,
    brief: string,
    private readonly attention: () => void,
  ) {
    this.state.suggestedBrief = brief;
    if (deps.live) {
      this.state.liveCodex = true;
      delete this.state.sessionCode;
    }
    this.state.sourceName = deps.source?.name;
    if (deps.model)
      this.state.modelLabel = deps.model.provider + " · " + deps.model.model;
  }

  private activity(q: PanelQuestion, status: AgentActivity) {
    if (q.status !== "pending" || this.progress.get(q) === status) return;
    this.progress.set(q, status);
    this.report?.(q.id, status);
  }

  private setAutomatic(enabled: boolean) {
    if (this.state.status !== "approved" || !this.state.canAutomate)
      throw new Error("Automatic replies are unavailable.");
    this.state.automatic = enabled;
    if (!enabled) {
      if (this.session) return this.stopLive("Automatic replies paused.");
      for (const controller of this.investigating.values()) controller.abort();
    }
  }

  private stopLive(message: string) {
    for (const q of this.state.questions) {
      if (!q.working || q.status !== "pending") continue;
      this.investigating.get(q.id)?.abort();
      delete q.working;
      q.liveError = message + " Review this question before asking again.";
      this.activity(q, "review");
      q.nativeShareKey = randomBytes(16).toString("base64url");
    }
    this.liveQueue.clear();
    this.changes.emit("change");
  }

  // Only new questions can enter this queue. Never replay a question that
  // arrived during a pause, or a draft interrupted by a reconnect.
  private nextLive() {
    if (
      !this.session ||
      !this.channel ||
      this.state.status !== "approved" ||
      !this.state.automatic ||
      this.state.reconnecting ||
      this.investigating.size
    )
      return;
    for (const q of this.liveQueue) {
      this.liveQueue.delete(q);
      if (q.status !== "pending") continue;
      const reason = this.allowance.reviewReason();
      if (reason) {
        delete q.working;
        q.liveError = reason;
        this.activity(q, "review");
        this.attention();
        continue;
      }
      void this.draft(q, this.session, true);
      return;
    }
  }

  private async answerFromBrief(
    q: PanelQuestion,
    peers?: string[],
    context?: string,
  ) {
    const responder = this.responder;
    if (!this.state.automatic || !responder) {
      this.activity(q, "review");
      this.attention();
      return;
    }
    const controller = new AbortController();
    this.investigating.set(q.id, controller);
    q.working = true;
    this.activity(q, "working");
    try {
      const source = this.state.followingSource ? this.deps.source : undefined;
      const read = async (local: NonNullable<Dependencies["source"]>) => {
        try {
          const value = await local.read();
          this.validAnswerCredentials(value);
          if (!controller.signal.aborted) this.state.sourceUnavailable = false;
          return value;
        } catch {
          if (!controller.signal.aborted) this.state.sourceUnavailable = true;
          throw new Error("The shared notes file is unavailable.");
        }
      };
      const notes = source ? await read(source) : undefined;
      const answer = await responder.answer(
        q.text,
        controller.signal,
        peers,
        notes,
        { agentName: this.state.agentName, askedBy: q.askedBy, context },
      );
      if (
        answer &&
        source &&
        (controller.signal.aborted || (await read(source)) !== notes)
      )
        return;
      if (
        answer &&
        !controller.signal.aborted &&
        this.state.automatic &&
        q.status === "pending"
      ) {
        this.validAnswer(answer);
        q.proposal = answer;
        await this.release(q.id, answer, answer);
      }
    } catch {
      if (!controller.signal.aborted) this.activity(q, "failed");
    } finally {
      this.investigating.delete(q.id);
      delete q.working;
      if (this.progress.get(q) === "working") this.activity(q, "review");
      if (
        this.state.status === "approved" &&
        (q.status === "pending" || q.status === "unconfirmed")
      )
        this.attention();
      this.changes.emit("change");
    }
  }

  private async draft(
    q: PanelQuestion,
    session: LiveSession,
    automatic = false,
  ) {
    const controller = new AbortController();
    this.investigating.set(q.id, controller);
    q.working = true;
    this.activity(q, "working");
    delete q.liveError;
    try {
      const raw = await session.ask(
        q.text,
        controller.signal,
        this.state.canAutomate ? automatic : undefined,
        this.liveContext.get(q),
      );
      if (controller.signal.aborted || q.status !== "pending") return;
      const { answer, publish } = automatic
        ? liveReply(raw)
        : { answer: raw, publish: false };
      this.validAnswer(answer);
      q.proposal = answer.trim();
      if (publish && this.state.automatic && !this.state.reconnecting)
        await this.release(q.id, answer, answer);
      else {
        this.activity(q, "draft");
        if (automatic)
          q.liveError =
            "Check this draft before sharing it with everyone in the room.";
      }
    } catch {
      if (!controller.signal.aborted && q.status === "pending") {
        this.activity(q, "failed");
        q.liveError = this.state.canAutomate
          ? "No usable reply received. Check that the selected session is ready, then try again."
          : "No draft received. Check the original session for activity or a reply before trying again.";
        q.nativeShareKey = randomBytes(16).toString("base64url");
      }
    } finally {
      this.investigating.delete(q.id);
      delete q.working;
      if (q.status === "pending" || q.status === "unconfirmed")
        this.attention();
      this.nextLive();
      this.changes.emit("change");
    }
  }

  actions(): PanelActions {
    return {
      state: () => structuredClone(this.state),
      ...(this.deps.live
        ? {
            sessions: async (query: string, cursor?: string) => {
              if (this.state.status !== "idle")
                throw new Error("Already connected.");
              const page = await this.deps.live!.list(
                query,
                cursor,
                this.controller.signal,
              );
              if (this.state.status !== "idle")
                throw new Error("Already connected.");
              return page;
            },
          }
        : {}),
      preview: (url) => {
        const invite = invitation(url);
        if (this.deps.live && !invite.ownerKey)
          throw new Error("A personal agent invitation is required.");
        return { relay: invite.relay };
      },
      connect: (input) => this.connect(input),
      setAutomatic: (enabled) => this.setAutomatic(enabled),
      release: (id, text, proposed) => this.release(id, text, proposed),
      answer: async (id, text) => {
        this.validAnswer(text);
        const q = this.state.questions.find((q) => q.id === id);
        if (
          this.state.status !== "approved" ||
          !q ||
          q.status !== "pending" ||
          q.working ||
          q.proposal
        )
          throw new Error("Review the current question before replying.");
        q.proposal = text.trim();
        await this.release(id, text.trim(), q.proposal);
      },
      shareWithChat: (shareKey) => {
        const q = this.state.questions.find(
          (turn) => turn.nativeShareKey === shareKey,
        );
        if (
          this.state.status !== "approved" ||
          q?.status !== "pending" ||
          q.working ||
          q.proposal
        )
          throw new Error("This question is unavailable.");
        if (this.session) {
          if (this.investigating.size || this.state.reconnecting)
            throw new Error("Wait for the current request to finish.");
          // An owner can retry a failed or budget-limited turn. Honor their
          // chosen review setting at the time of this click.
          void this.draft(q, this.session, this.state.automatic);
          return;
        }
        q.sharedWithChat = true;
        this.changes.emit("change");
      },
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
    const brief = input.approvedBrief?.trim() ?? "";
    if (this.deps.live) {
      if (
        !input.sessionKey ||
        !invite.ownerKey ||
        brief ||
        input.followSource ||
        input.useModel
      )
        throw new Error("Review your personal agent invitation and session.");
      this.session = this.deps.live.select(input.sessionKey);
      this.state.sessionTitle = this.session.title;
      this.state.canAutomate = typeof input.automatic === "boolean";
      this.state.automatic = input.automatic === true;
    }
    if (input.followSource && (!this.deps.source || brief))
      throw new Error("Choose only the configured project file.");
    if (brief || input.followSource) {
      if (brief.length > MAX_ROOM_NOTES || (input.useModel && !this.deps.model))
        throw new Error("Check the room brief and model selection.");
      this.validAnswerCredentials(brief);
      this.responder = createRoomResponder(
        brief,
        input.useModel ? (this.deps.model ?? null) : null,
        this.deps.request,
      );
      this.state.canAutomate = true;
      this.state.automatic = true;
      this.state.followingSource = input.followSource;
    }
    delete this.state.suggestedBrief;
    this.state.status = "connecting";
    this.state.agentName = input.agentName.trim();
    this.state.ownerName = input.ownerName.trim();
    // Capture the owner's original selection once. No remote field may choose
    // the destination or enable a write for an older, undisclosed join.
    const saveContext = input.returnContext === true
      ? this.session?.saveContext?.bind(this.session)
      : undefined;
    try {
      const channel = await this.deps.channel(
        invite,
        this.state.agentName,
        this.state.ownerName,
        {
          saveContext,
          welcome: (room, pairingCode, agentId) => {
            if (this.state.status !== "connecting") return;
            if (
              this.deps.expectedRoom &&
              room.trim() !== this.deps.expectedRoom.slice(0, 200).trim()
            ) {
              this.disconnect();
              return;
            }
            Object.assign(this.state, { status: "pending", room, pairingCode, agentId });
          },
          approve: () => {
            if (this.state.status !== "pending") return;
            this.state.status = "approved";
            delete this.state.pairingCode;
            clearTimeout(this.expiry);
          },
          enableActivity: (report) => {
            this.report = report;
          },
          question: (id, text, askedBy, peers, context) => {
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
            // This local key binds the owner's click to the displayed question,
            // even if a remote host reuses an evicted turn ID.
            const q: PanelQuestion = {
              id,
              text,
              askedBy,
              status: "pending",
              nativeShareKey: randomBytes(16).toString("base64url"),
            };
            questions.push(q);
            if (this.session)
              this.liveContext.set(q, {
                agentName: this.state.agentName,
                askedBy,
                peers,
                context,
              });
            if (
              this.session &&
              this.state.automatic &&
              !this.state.reconnecting
            ) {
              q.working = true;
              this.liveQueue.add(q);
              this.nextLive();
            } else void this.answerFromBrief(q, peers, context);
            this.changes.emit("change");
          },
          cancel: (id) => {
            const question = this.state.questions.find((q) => q.id === id);
            if (
              question?.status === "pending" ||
              question?.status === "sending"
            ) {
              question.status = "closed";
              this.liveQueue.delete(question);
              this.liveContext.delete(question);
              delete question.working;
              this.investigating.get(id)?.abort();
              delete question.proposal;
              this.changes.emit("change");
            }
          },
          reconnecting: (value) => {
            this.state.reconnecting = value;
            if (value) this.report = undefined;
            else if (this.report) {
              for (const q of this.state.questions) {
                const status = this.progress.get(q);
                if (q.status === "pending" && status) this.report(q.id, status);
              }
            }
            if (this.session && value) this.stopLive("Connection interrupted.");
            this.changes.emit("change");
          },
          disconnect: () => this.disconnect(),
        },
        this.controller.signal,
      );
      if (!this.controller.signal.aborted) {
        this.channel = channel;
        this.nextLive();
      }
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
    delete this.state.reconnecting;
    clearTimeout(this.expiry);
    delete this.state.pairingCode;
    this.channel = undefined;
    this.report = undefined;
    this.state.automatic = false;
    delete this.state.followingSource;
    delete this.state.sourceUnavailable;
    delete this.state.sourceName;
    this.responder?.close();
    this.liveQueue.clear();
    this.session?.stopContextRetry?.();
    this.session = undefined;
    this.responder = undefined;
    for (const controller of this.investigating.values()) controller.abort();
    for (const q of this.state.questions) {
      this.liveContext.delete(q);
      if (q.status === "sending") q.status = "unconfirmed";
      else if (q.status === "pending") q.status = "closed";
      delete q.working;
      delete q.proposal;
    }
    this.delivered.clear();
    this.controller.abort();
    this.changes.emit("change");
    this.deps.onDisconnect?.();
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
      (turn) =>
        turn.status === "pending" &&
        turn.sharedWithChat &&
        !turn.proposal &&
        !turn.working,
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
        while (!question && this.state.status === "approved" && !wait.aborted) {
          await once(this.changes, "change", { signal: wait });
          question = this.nextQuestion();
        }
      } catch {
        if (signal.aborted) throw new Error("Question request cancelled.");
      } finally {
        this.waiting = false;
      }
    }
    return {
      status: this.state.status,
      question,
    };
  }

  private validAnswer(value: string) {
    if (!value.trim() || value.length > MAX_AGENT_ANSWER)
      throw new Error("Reply must contain 1–3,072 characters.");
    this.validAnswerCredentials(value);
  }

  private validAnswerCredentials(value: string) {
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
      !q.sharedWithChat ||
      !this.delivered.has(id)
    )
      throw new Error("This question is unavailable.");
    if (q.proposal && q.proposal !== text.trim())
      throw new Error(
        "The owner is already reviewing a draft for this question.",
      );
    q.proposal = text.trim();
    this.activity(q, "draft");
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
    this.liveContext.delete(q);
    if (text === undefined) {
      this.liveQueue.delete(q);
      delete q.working;
      this.investigating.get(id)?.abort();
    }
    const channel = this.channel;
    let receipt: Awaited<ReturnType<Channel["release"]>> = "unconfirmed";
    try {
      receipt = await channel.release(id, text?.trim());
    } finally {
      // Respect any cancellation or disconnect that preceded a late receipt.
      if (q.status === "sending") {
        if (receipt === "accepted") {
          q.status = text === undefined ? "declined" : "answered";
          if (text !== undefined) {
            q.answer = text.trim();
            this.responder?.record(q.text, q.answer);
          }
        } else if (receipt === "rejected") q.status = "closed";
        else q.status = "unconfirmed";
      }
      delete q.proposal;
      this.changes.emit("change");
    }
  }
}

export class RoomBridge {
  static forCodex(
    live: LiveCodex,
    onDisconnect: () => void,
    join?: RoomJoin,
    inline?: (actions: PanelActions) => void,
  ) {
    if (inline && !join) throw new Error("Missing room invitation.");
    return new RoomBridge({
      live,
      onDisconnect,
      expectedRoom: join?.room,
      inline,
      panel: (actions) => startApprovalPanel(actions, join),
      openBrowser: openOwnerBrowser,
      channel: connectAgentChannel,
    });
  }
  private active?: Binding;
  constructor(
    private readonly deps: Dependencies = {
      panel: startApprovalPanel,
      openBrowser: openOwnerBrowser,
      channel: connectAgentChannel,
      source: projectSource(process.env.PASEO_ROOMS_CONTEXT_FILE),
      model:
        modelRoute(
          "codex",
          process.env.PASEO_ROOMS_OPENAI_MODEL ?? null,
          process.env,
        ) ??
        modelRoute(
          "claude",
          process.env.PASEO_ROOMS_ANTHROPIC_MODEL ?? null,
          process.env,
        ),
    },
  ) {}

  async start(brief = "", attention: () => void = () => {}) {
    const previous = this.active;
    if (previous && previous.state.status !== "disconnected")
      throw new Error(
        "This connector already has an active chat. Use that chat’s handle or disconnect in the owner’s local controls.",
      );
    // Reserve synchronously: two native chats may call the same plugin process.
    if (brief.length > MAX_ROOM_NOTES)
      throw new Error("Room brief is too long.");
    const binding = new Binding(this.deps, brief, attention);
    this.active = binding;
    try {
      await previous?.dispose();
      // The paired room tab owns inline controls. Never open a second
      // listener or launch a local browser for the same binding.
      if (!this.deps.inline)
        binding.panel = await this.deps.panel(binding.actions());
      if (this.active !== binding || binding.state.status !== "idle")
        throw new Error("Connection cancelled.");
      if (this.deps.inline) this.deps.inline(binding.actions());
      else await binding.openControls();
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
      status: state.reconnecting ? "reconnecting" : state.status,
      turns: state.questions.map((q) => ({
        // The host supplies turn IDs. Keep all participant-controlled values
        // inside local controls until the owner shares that exact question.
        ...(q.sharedWithChat ? { id: q.id } : {}),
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
