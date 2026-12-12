import { ROOM_NAME_LIMIT } from "../shared/room-details.js";
import { mentionsParticipant } from "../shared/room-mentions.js";
import { clearRoomAttention, requestRoomAttention } from "./room-attention.js";
import crypto from "node:crypto";
import { MAX_REPLAY_IDS, trackRoomState } from "./room-store.js";
import { agentNameKey, HostAgentQuestions } from "./host-agent-questions.js";
import { RoomAgents } from "./room-agents.js";
import { GuestHandoff } from "./guest-handoff.js";
import { unref } from "./room-timers.js";
import {
  conversationHost,
  HOST_REPLY_FAILED,
  isolatedReply,
  type RoomImages,
  type RoomHost,
} from "./conversation-host.js";
import { recordConversation, recordRoomMessage } from "./room-transcript.js";
import type { TimelineEntry } from "./paseo.js";
import { consultHost } from "./consult-host.js";
import { routeMessage } from "./room-routing.js";
import {
  ROOM_AGENTS_CAPABILITY,
  MAX_LEGACY_AGENT_TURN,
  isAgentActivity,
  validParticipantSecret,
} from "../shared/room-agents.js";
import { RoomMembers, type RoomMember } from "./room-members.js";
import { authorizeHost } from "./host-access.js";
import { createDaemonChannel, type EncryptedChannel } from "./paseo-e2ee.js";
import {
  agentInfo,
  fetchFullHistory,
  listRoomQuestions,
  subscribeAgent,
} from "./paseo.js";
import {
  publicRoomStream,
  publicRoomHistory,
  requiresRoomSnapshot,
} from "./public-events.js";
import {
  getRoom,
  saveRoomState,
  isSecureRoom,
  timingSafeEqual,
  type AnyRoom,
  type SecureRoom,
} from "./rooms.js";
import { RoomPresence, sanitizeParticipantName } from "./presence.js";
import { secureTransport, deliverOuterRecord } from "./room-transport.js";
import { MAX_V2_PAYLOAD_BYTES, parseV2OuterRecord } from "./relay/protocol.js";
import { type RoomSocket } from "./relay-client.js";
import type { RoomQuestionResponse } from "./questions.js";
import {
  ANSWER_RECEIPTS_CAPABILITY,
  ROOM_REVOKED,
} from "../shared/room-protocol.js";
import {
  IMAGE_CAPABILITY,
  isObject,
  validId,
} from "../shared/room-attachments.js";
import {
  beginImage,
  appendImage,
  finishImage,
  cancelImage,
  readImage,
  disconnectAttachments,
  decorateRoomItem,
  submitRoomMessage,
  submissionStatus,
} from "./room-attachments.js";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });
const MAX_APP_RECORD_BYTES = 64 * 1024;
const MAX_PENDING_APP_RECORDS = 4;
const MAX_PENDING_APP_BYTES = MAX_APP_RECORD_BYTES * 2;

const MAX_PENDING_HANDSHAKES_PER_ROOM = 8;
const HANDSHAKE_TIMEOUT_MS = 10_000;
export const SECURE_ROOM_OPERATION_TIMEOUT_MS = 15_000;

interface SecureLiveRoom {
  questionIds: Set<string>;
  sessionId: string;
  clients: Set<SecureClient>;
  presence: RoomPresence<SecureClient>;
  unsubscribe: (() => void) | null;
  subscribing: Promise<void> | null;
}

interface SecureClient {
  socket: RoomSocket;
  channel: EncryptedChannel;
  room: SecureRoom;
  memberId: string;
  participant?: RoomMember;
  hostApprovals: boolean;
  name: string;
  clientSeq: number;
  hostSeq: number;
  images: boolean;
  connector: boolean;
  handoff?: GuestHandoff;
  activitySupported: boolean;
  typingSupported: boolean;
  lastTyping?: number;
  typingExpiry?: ReturnType<typeof setTimeout>;
  roomAgents: boolean;
  routing: boolean;
  conversation: boolean;
  readWindow: number;
  readBytes: number;
  ready: boolean;
  closed: boolean;
  work: AbortController;
  inputLeases: Set<() => void>;
  output: Promise<void>;
  outputCount: number;
  outputBytes: number;
  initializing: Array<{ kind: string; payload: unknown }>;
  initializingBytes: number;
  close(): void;
}

interface SecureRoomDependencies {
  agentInfo: typeof agentInfo;
  fetchFullHistory: typeof fetchFullHistory;
  listRoomQuestions: typeof listRoomQuestions;
  reply: typeof isolatedReply;
  postToRoom?: typeof postToRoom;
  subscribeAgent: typeof subscribeAgent;
}

const defaultDependencies: SecureRoomDependencies = {
  agentInfo,
  fetchFullHistory,
  listRoomQuestions,
  reply: isolatedReply,
  subscribeAgent,
};

type JoinRecord = {
  v: 2;
  kind: "join" | "join_agent";
  resumeAgent?: string;
  ownerName?: string;
  ownerKey?: string;
  participantSecret?: string;
  hostTicket?: string;
  joinAttemptId: string;
  inviteSecret: string;
  displayName: string;
  capabilities?: unknown;
};

type ClientRecord = {
  v: 2;
  sessionId: string;
  seq: number;
  id: string;
  kind: string;
  payload: unknown;
};

// Only a privately launched browser can speak as the named room host.
// Disambiguate names in chat as well as in the mention picker.
function guestName(room: SecureRoom, name: string, agent = false) {
  if (!room.hostName || agentNameKey(name) !== agentNameKey(room.hostName))
    return name;
  const suffix = agent ? " (agent)" : " (guest)";
  return name.slice(0, ROOM_NAME_LIMIT - suffix.length).trimEnd() + suffix;
}

const membersByRoom = new WeakMap<SecureRoom, RoomMembers>();
function roomMembers(room: SecureRoom): RoomMembers {
  roomAgents(room); // Restore the roster and its owners together before a join.
  return membersByRoom.get(room)!;
}
const lastCheckpoint = new WeakMap<SecureRoom, number>();
// A failed write can leave a retired membership or agent grant on disk.
// One retry timer per room runs independently of incoming tickets.
// Until a write succeeds, close stale reconnects without a terminal receipt.
const checkpointRetries = new WeakMap<
  SecureRoom,
  ReturnType<typeof setTimeout>
>();
function retryCheckpoint(room: SecureRoom, delay: number) {
  const timer = setTimeout(() => {
    if (getRoom(room.token) !== room) {
      checkpointRetries.delete(room);
      return;
    }
    try {
      checkpoint(room);
    } catch (error) {
      if (!(
        error instanceof Error && error.message === "room_storage_unavailable"
      ))
        throw error;
      retryCheckpoint(room, Math.min(60_000, delay * 2));
    }
  }, delay);
  unref(timer);
  checkpointRetries.set(room, timer);
}

function checkpoint(room: SecureRoom, publish = false) {
  const retry = checkpointRetries.get(room);
  try {
    saveRoomState(room);
    lastCheckpoint.set(room, Date.now());
  } catch {
    if (retry === undefined) {
      // Never log a private filesystem path, invitation or credential.
      console.error(
        "Could not save room state. Check the host data directory.",
      );
      retryCheckpoint(room, 1_000);
    }
    throw new Error("room_storage_unavailable");
  }
  if (retry !== undefined) {
    clearTimeout(retry);
    checkpointRetries.delete(room);
  }
  // Recover the roster update that could not be published during the outage.
  if (publish || retry !== undefined) {
    const agents = agentsByRoom.get(room);
    if (agents) {
      if (agents.paused)
        for (const controller of directTurns.get(room) ?? [])
          controller.abort();
      recordConversation(room, agents.snapshot(true));
      syncHostObserver(room, agents);
    }
    const peers = liveAgentConnections.get(room.token);
    if (peers && agents) {
      const current = agents.snapshot(true);
      for (const peer of peers.clients) {
        if (peer.ready && !peer.closed)
          peer.handoff?.update(current, peer.memberId);
      }
    }
    const live = liveSecureRooms.get(room.token);
    if (live) broadcastCollaboration(room, live);
  }
}
const agentsByRoom = new WeakMap<SecureRoom, RoomAgents>();
const hostObservers = new Map<
  string,
  {
    observer: HostAgentQuestions;
    rooms: Set<SecureRoom>;
  }
>();
const connectorSources = new WeakMap<
  SecureRoom,
  {
    deps: SecureRoomDependencies;
    rateLimit: (token: string) => boolean;
  }
>();
const liveSecureRooms = new Map<string, SecureLiveRoom>();
// Independent of the projected Paseo timeline: a rewind only reconnects browsers.
const liveAgentConnections = new Map<string, SecureLiveRoom>();
const pendingHandshakes = new Map<string, number>();
const pendingSockets = new Map<string, Set<RoomSocket>>();
let totalQueuedInputs = 0;
let totalQueuedBytes = 0;
let reconnectUntil = 0;

export function hasActiveRoomConnections(): boolean {
  return (
    Date.now() < reconnectUntil ||
    pendingHandshakes.size > 0 ||
    liveSecureRooms.size > 0 ||
    liveAgentConnections.size > 0 ||
    [...hostObservers.values()].some((group) =>
      [...group.rooms].some((room) => roomAgents(room).pending),
    )
  );
}

function randomId(): string {
  return crypto.randomBytes(16).toString("base64url");
}

function rememberOnce(values: string[], value: string): boolean {
  if (values.includes(value)) return false;
  values.push(value);
  if (values.length > MAX_REPLAY_IDS)
    values.splice(0, values.length - MAX_REPLAY_IDS);
  return true;
}

function encodeJson(value: unknown): ArrayBuffer {
  return textEncoder.encode(JSON.stringify(value)).buffer;
}

function decodeJson(data: string | ArrayBuffer): unknown {
  const raw = typeof data === "string" ? data : textDecoder.decode(data);
  if (Buffer.byteLength(raw, "utf8") > MAX_APP_RECORD_BYTES)
    throw new Error("app record too large");
  return JSON.parse(raw);
}

function recordByteLength(data: string | ArrayBuffer): number {
  return typeof data === "string"
    ? Buffer.byteLength(data, "utf8")
    : data.byteLength;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJoinRecord(data: string | ArrayBuffer): JoinRecord | null {
  try {
    const value = decodeJson(data);
    if (!isRecord(value)) return null;
    if (
      value.v !== 2 ||
      (value.kind !== "join" && value.kind !== "join_agent") ||
      (value.kind === "join_agent" && typeof value.ownerName !== "string") ||
      (value.resumeAgent !== undefined &&
        (value.kind !== "join_agent" ||
          value.ownerKey !== undefined ||
          !validId(value.resumeAgent) ||
          !validParticipantSecret(value.inviteSecret))) ||
      (value.ownerKey !== undefined &&
        (value.kind !== "join_agent" ||
          !validParticipantSecret(value.ownerKey))) ||
      (value.participantSecret !== undefined &&
        (value.kind !== "join" ||
          !validParticipantSecret(value.participantSecret))) ||
      (value.hostTicket !== undefined &&
        (value.kind !== "join" || !validParticipantSecret(value.hostTicket))) ||
      typeof value.joinAttemptId !== "string" ||
      typeof value.inviteSecret !== "string" ||
      typeof value.displayName !== "string"
    )
      return null;
    return {
      v: 2,
      kind: value.kind,
      ...(typeof value.resumeAgent === "string"
        ? { resumeAgent: value.resumeAgent }
        : {}),
      ...(typeof value.ownerName === "string"
        ? { ownerName: value.ownerName }
        : {}),
      ...(typeof value.ownerKey === "string"
        ? { ownerKey: value.ownerKey }
        : {}),
      ...(typeof value.participantSecret === "string"
        ? { participantSecret: value.participantSecret }
        : {}),
      ...(typeof value.hostTicket === "string"
        ? { hostTicket: value.hostTicket }
        : {}),
      joinAttemptId: value.joinAttemptId,
      inviteSecret: value.inviteSecret,
      displayName: value.displayName,
      ...(value.capabilities !== undefined
        ? { capabilities: value.capabilities }
        : {}),
    };
  } catch {
    return null;
  }
}

function parseClientRecord(data: string | ArrayBuffer): ClientRecord | null {
  try {
    const value = decodeJson(data);
    if (!isRecord(value)) return null;
    if (
      value.v !== 2 ||
      typeof value.sessionId !== "string" ||
      typeof value.seq !== "number" ||
      !Number.isSafeInteger(value.seq) ||
      value.seq < 1 ||
      typeof value.id !== "string" ||
      typeof value.kind !== "string" ||
      ![
        "message",
        "ask_agent",
        "pause_my_agent",
        "host_decision",
        "room_message",
        "leave_room",
        "save_agent_context",
        "agent_context_result",
        "remove_my_agent",
        "stop_discussion",
        "agent_reply",
        "agent_decline",
        "agent_ping",
        "typing",
        "agent_activity",
        "agent_disconnect",
        "answer",
        "answer_prompts",
        "image_begin",
        "image_chunk",
        "image_finish",
        "image_cancel",
        "image_read",
        "submission_status",
      ].includes(value.kind) ||
      value.id.length > 64
    )
      return null;
    return {
      v: 2,
      sessionId: value.sessionId,
      seq: value.seq,
      id: value.id,
      kind: value.kind,
      payload: value.payload,
    };
  } catch {
    return null;
  }
}

function payloadString(payload: unknown, key: string): string | null {
  return isRecord(payload) && typeof payload[key] === "string"
    ? payload[key]
    : null;
}

// Host-only uploads, oversized messages and older encrypted clients use the
// timeline protocol. Their events belong only to this room, never the daemon.
const localHistory = new WeakMap<SecureRoom, TimelineEntry[]>();
const sharedText = new WeakMap<SecureRoom, string>();
const directTurns = new WeakMap<SecureRoom, Set<AbortController>>();
function rememberSharedText(room: SecureRoom, item: unknown) {
  if (
    !isObject(item) ||
    typeof item.text !== "string" ||
    !(item.type === "user_message" || item.type === "assistant_message")
  )
    return;
  const line = JSON.stringify({ speaker: item.type, text: item.text });
  sharedText.set(
    room,
    ((sharedText.get(room) ?? "") + "\n" + line).slice(-8000),
  );
}

function roomHost(deps: RoomHost, room: SecureRoom) {
  return conversationHost(deps, room.agentId, () => sharedText.get(room) ?? "");
}

function postToRoom(
  room: SecureRoom,
  text: string,
  options: { messageId: string; images?: RoomImages } | undefined,
  signal: AbortSignal,
  deps: RoomHost,
  name: string,
): Promise<void> {
  signal.throwIfAborted();
  const turns = directTurns.get(room) ?? new Set<AbortController>();
  if (turns.size >= 4) throw new Error("send_busy");
  const controller = new AbortController();
  turns.add(controller);
  directTurns.set(room, turns);
  const turnId = options?.messageId ?? randomId();
  const prefix = "[" + name + "]\n";
  const message = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  const emit = (event: object) => {
    const live = liveSecureRooms.get(room.token);
    if (live)
      broadcastSecure(live, "event", {
        type: "stream",
        event,
        timestamp: new Date().toISOString(),
      });
  };
  const publish = (user: boolean, body: string) => {
    const messageId = user ? turnId : randomId();
    const item = {
      type: user ? "user_message" : "assistant_message",
      messageId,
      text: body,
    };
    const history = localHistory.get(room) ?? [];
    history.push({ item, turnId, timestamp: new Date().toISOString() });
    while (
      history.length > 64 ||
      Buffer.byteLength(JSON.stringify(history)) > 192 * 1024
    )
      history.shift();
    localHistory.set(room, history);
    rememberSharedText(room, item);
    recordRoomMessage(
      room,
      messageId,
      user ? name : "Host agent",
      user ? message || "[Image]" : body,
    );
    emit({ type: "timeline", turnId, item: decorateRoomItem(room, item) });
  };
  const input = {
    speaker: name,
    text: message,
    fromAgent: false,
    peers: [],
    context: roomAgents(room).conversationContext(),
  };
  // Snapshot before we publish, so the current post is included only once.
  const background = sharedText.get(room) ?? "";
  const response = conversationHost(
    deps,
    room.agentId,
    () => background,
    options?.images,
  )(input, controller.signal);
  emit({ type: "turn_started", turnId });
  publish(true, text);
  // Acknowledge the accepted post immediately. Keep its reply alive across
  // browser reconnections, but cancel it on room closure or pause.
  void response
    .catch(() => HOST_REPLY_FAILED)
    .then((answer) => {
      if (
        !controller.signal.aborted &&
        getRoom(room.token) === room &&
        !roomAgents(room).paused
      )
        publish(false, answer);
    })
    .finally(() => {
      turns.delete(controller);
      if (getRoom(room.token) === room)
        emit({ type: "turn_completed", turnId });
    });
  return Promise.resolve();
}

function payloadAnswers(
  payload: unknown,
): RoomQuestionResponse["answers"] | null {
  if (!isRecord(payload) || !Array.isArray(payload.answers)) return null;
  const answers: RoomQuestionResponse["answers"] = [];
  for (const answer of payload.answers) {
    if (
      !isRecord(answer) ||
      typeof answer.questionIndex !== "number" ||
      !Number.isSafeInteger(answer.questionIndex) ||
      answer.questionIndex < 0 ||
      !Array.isArray(answer.optionLabels) ||
      !answer.optionLabels.every(
        (label) => typeof label === "string" && label.length > 0,
      ) ||
      (answer.other !== undefined && typeof answer.other !== "string")
    ) {
      return null;
    }
    answers.push({
      questionIndex: answer.questionIndex,
      optionLabels: answer.optionLabels,
      ...(typeof answer.other === "string" ? { other: answer.other } : {}),
    });
  }
  return answers;
}

async function roomSnapshot(
  room: SecureRoom,
  participants: unknown[],
  deps: SecureRoomDependencies,
  questionIds: Set<string>,
): Promise<Record<string, unknown>> {
  const info = await deps.agentInfo(room.agentId);
  const questions = (await deps.listRoomQuestions(room.agentId)).filter(
    (q) => q.kind === "question",
  );
  for (const question of questions) questionIds.add(question.id);
  const entries = publicRoomHistory(await deps.fetchFullHistory(room.agentId));
  const history = [...entries, ...(localHistory.get(room) ?? [])].sort((a, b) =>
    (a.timestamp ?? "").localeCompare(b.timestamp ?? ""),
  );
  sharedText.delete(room);
  for (const { item } of history.slice(-100)) rememberSharedText(room, item);
  return {
    room: {
      label: room.label,
      ...(room.hostName ? { hostName: room.hostName } : {}),
      ...(room.description ? { description: room.description } : {}),
      createdAt: room.createdAt,
      agent: info
        ? { title: info.title, status: info.status, provider: info.provider }
        : null,
      questions,
    },
    history: history.map((entry) => ({
      ...entry,
      item: decorateRoomItem(room, entry.item),
    })),
    participants,
    working: info?.status === "running",
  };
}

function hasSecureRoomCapacity(token: string): boolean {
  const totalClients = [
    ...liveSecureRooms.values(),
    ...liveAgentConnections.values(),
  ].reduce((sum, room) => sum + room.clients.size, 0);
  return (
    (liveSecureRooms.get(token)?.clients.size ?? 0) +
      (liveAgentConnections.get(token)?.clients.size ?? 0) <
      32 && totalClients < 128
  );
}

function approvedHostAgents(agentId: string) {
  return [...(hostObservers.get(agentId)?.rooms ?? [])].flatMap((room) =>
    roomAgents(room)
      .registrations()
      .filter((a) => a.status === "approved")
      .map((agent) => ({ agent, room })),
  );
}

// Display names are supplied by room participants. Expose recognizable names
// as JSON data, omitting controls, ambiguous addresses and unavailable agents.
function addressableHostAgents(agentId: string) {
  const candidates = approvedHostAgents(agentId);
  const seen = new Set(["host"]),
    blocked = new Set(["host"]);
  for (const [token, live] of liveSecureRooms) {
    if (getRoom(token)?.agentId === agentId)
      for (const p of live.presence.list()) blocked.add(agentNameKey(p.name));
  }
  for (const { agent, room } of candidates) {
    if (room.hostName) blocked.add(agentNameKey(room.hostName));
    const key = agentNameKey(agent.name);
    if (seen.has(key)) blocked.add(key);
    seen.add(key);
  }
  return candidates.filter(
    ({ agent, room }) =>
      !blocked.has(agentNameKey(agent.name)) &&
      !roomAgents(room).paused &&
      !agent.paused &&
      !agent.offline &&
      /^[\p{L}\p{M}\p{N} ._()’'\-]+$/u.test(agent.name) &&
      !roomAgents(room).isBusy(agent.id),
  );
}
export function addressableHostAgentNames(agentId: string): string[] {
  return addressableHostAgents(agentId).map(({ agent }) => agent.name);
}

function syncHostObserver(room: SecureRoom, agents: RoomAgents) {
  const source = connectorSources.get(room);
  if (!source) return;
  const group = hostObservers.get(room.agentId);
  if (!agents.registrations().some((a) => a.status === "approved")) {
    if (group?.rooms.delete(room) && !group.rooms.size) {
      hostObservers.delete(room.agentId);
      group.observer.stop();
    }
    return;
  }
  if (group) {
    group.rooms.add(room);
    return;
  }
  const rooms = new Set([room]);
  const observer = new HostAgentQuestions(
    room.agentId,
    source.deps.subscribeAgent,
    () =>
      new Set(approvedHostAgents(room.agentId).map(({ agent }) => agent.id)),
    (name) => {
      const match = addressableHostAgents(room.agentId).find(
        ({ agent }) => agentNameKey(agent.name) === name,
      );
      if (!match) return;
      const { room: target, agent } = match;
      return {
        id: agent.id,
        ask: (question, sourceMessageId) => {
          const destination = connectorSources.get(target);
          if (!destination || getRoom(target.token) !== target) return;
          const admit = () => destination.rateLimit(target.token);
          // One native observer can serve multiple rooms. Use only the
          // addressed room's clients, host connection and admission budget.
          // A just-admitted browser can receive its welcome before the send
          // promise settles. Its authenticated capabilities are already known.
          const clients = liveSecureRooms.get(target.token)?.clients;
          const conversational =
            clients &&
            [...clients].some(
              (client) =>
                !client.closed &&
                !client.participant?.left &&
                client.roomAgents &&
                client.routing &&
                client.conversation,
            );
          try {
            const agents = roomAgents(target);
            if (conversational) {
              agents.askFromHost(
                agent,
                question,
                admit,
                roomHost(destination.deps, target),
                admit,
              );
            } else {
              agents.ask(agent.id, question, "Host agent", undefined, {
                hostQuestion: true,
                sourceMessageId,
                admit,
              });
            }
          } catch (error) {
            // There is no requesting socket here. A full or unavailable
            // destination must neither interrupt observation nor reroute.
            if (!(
              error instanceof Error &&
              ["rate_limited", "agent_unavailable", "agent_busy"].includes(
                error.message,
              )
            ))
              console.warn("Could not deliver a native room request.");
          }
        },
      };
    },
  );
  hostObservers.set(room.agentId, { observer, rooms });
  observer.start();
}

export function roomAgents(room: SecureRoom): RoomAgents {
  let agents = agentsByRoom.get(room);
  if (!agents) {
    const resultKeys = new Set<string>();
    agents = new RoomAgents(
      () => checkpoint(room, true),
      (request, pending) => {
        const live = liveSecureRooms.get(room.token);
        if (live) {
          for (const client of live.clients) {
            if (
              client.hostApprovals &&
              client.participant &&
              !client.participant.left
            )
              deliverUpdate(
                live,
                client,
                "host_approvals",
                roomAgents(room).hostRequests(client.participant.id),
              );
          }
        }
        if (!pending || !request.pairingCode) {
          clearRoomAttention(room.token, request.id);
          return;
        }
        requestRoomAttention(
          room.agentId,
          room.token,
          request.id,
          {
            kind: "admission",
            room: room.label,
            owner: request.ownerName,
            agent: request.name,
            code: request.pairingCode,
          },
          ({ action }) => {
            const roster = roomAgents(room);
            const accepted =
              action === "approve"
                ? roster.approve(request.id)
                : roster.remove(request.id);
            if (!accepted) throw new Error("This agent request has closed.");
          },
        );
      },
      (entry, hostQuestion) => {
        if (getRoom(room.token) !== room) return;
        const names = liveSecureRooms
          .get(room.token)
          ?.presence.list()
          .map((p) => p.name) ?? [room.hostName ?? "Host"];
        const mentioned =
          entry.answer &&
          mentionsParticipant(entry.answer, room.hostName ?? "Host", names);
        if (!hostQuestion && !mentioned) return;
        const key = "result:" + agentNameKey(entry.agentName);
        resultKeys.delete(key);
        resultKeys.add(key);
        if (resultKeys.size > 4) {
          const oldest = resultKeys.values().next().value!;
          resultKeys.delete(oldest);
          clearRoomAttention(room.token, oldest);
        }
        requestRoomAttention(
          room.agentId,
          room.token,
          key,
          {
            kind: mentioned ? "mention" : "result",
            room: room.label,
            from: entry.agentName,
            text: hostQuestion
              ? entry.question +
                "\n\n" +
                (entry.answer ??
                  "The agent closed this question without an answer.")
              : entry.answer!,
          },
          () => {},
        );
      },
      (thread) => {
        if (getRoom(room.token) !== room) return;
        requestRoomAttention(
          room.agentId,
          room.token,
          "decision",
          {
            kind: "mention",
            room: room.label,
            from: "Room agents",
            text: (thread.message + "\n\n" + thread.answer).slice(0, 1000),
          },
          () => {},
        );
      },
      () =>
        liveSecureRooms
          .get(room.token)
          ?.presence.list()
          .map((p) => p.name) ?? [room.hostName ?? "Host"],
    );
    agentsByRoom.set(room, agents);
    const saved = trackRoomState(room, () => ({
      members: membersByRoom.get(room)!.checkpoint(),
      agents: agentsByRoom.get(room)!.checkpoint(),
    }));
    const members = new RoomMembers(saved?.members);
    membersByRoom.set(room, members);
    if (saved) {
      // Leaving invalidates all owner-bound approvals, even if a crash happened
      // while several of the owner's connections were being removed.
      const owners = new Set(saved.members.identities.map((m) => m.id));
      saved.agents.approved = saved.agents.approved.filter(
        (a) => !a.ownerId || owners.has(a.ownerId),
      );
      agents.restore(saved.agents, !!room.agentsPaused);
      recordConversation(room, agents.snapshot(true), true);
    } else if (room.agentsPaused) agents.setPaused(true);
  }
  return agents;
}

function getLiveSecureRoom(
  room: SecureRoom,
  connector: boolean,
): SecureLiveRoom {
  const connections = connector ? liveAgentConnections : liveSecureRooms;
  let live = connections.get(room.token);
  if (!live) {
    live = {
      sessionId: randomId(),
      questionIds: new Set(),
      clients: new Set(),
      presence: new RoomPresence(room.hostName),
      unsubscribe: null,
      subscribing: null,
    };
    connections.set(room.token, live);
  }
  return live;
}

function retireLiveSecureRoom(token: string, live: SecureLiveRoom): void {
  if (liveSecureRooms.get(token) === live) liveSecureRooms.delete(token);
  if (liveAgentConnections.get(token) === live)
    liveAgentConnections.delete(token);
  const unsubscribe = live.unsubscribe;
  live.unsubscribe = null;
  unsubscribe?.();
}

function fitsSecureRecord(client: SecureClient, encoded: ArrayBuffer): boolean {
  // The relay caps the encrypted payload, including the channel's framing.
  return (
    encoded.byteLength <= MAX_APP_RECORD_BYTES &&
    client.channel.outboundWireByteLength(encoded) <= MAX_V2_PAYLOAD_BYTES
  );
}

async function sendSecure(
  live: SecureLiveRoom,
  client: SecureClient,
  kind: string,
  payload: unknown,
): Promise<void> {
  if (client.closed || getRoom(client.room.token) !== client.room)
    throw new Error("room closed");
  const bytes = encodeJson(payload).byteLength;
  if (client.outputCount >= 8 || client.outputBytes + bytes > 128 * 1024) {
    client.close();
    throw new Error("slow client");
  }
  client.outputCount++;
  client.outputBytes += bytes;
  const next = client.output.then(async () => {
    if (client.closed || getRoom(client.room.token) !== client.room)
      throw new Error("room closed");
    const record = {
      v: 2,
      sessionId: live.sessionId,
      seq: client.hostSeq + 1,
      id: randomId(),
      kind,
      payload,
    };
    const encoded = encodeJson(record);
    if (!fitsSecureRecord(client, encoded))
      throw new Error("secure room record exceeds the protocol limit");
    client.hostSeq += 1;
    await client.channel.send(encoded);
  });
  client.output = next.catch(() => client.close());
  try {
    await next;
  } finally {
    client.outputCount--;
    client.outputBytes -= bytes;
  }
}

/**
 * The first encrypted record contains the room snapshot. A long-lived Paseo
 * timeline can exceed the v2 record limit, which used to make the *relay
 * control* WebSocket exceed its limit and drop every guest as the snapshot was
 * forwarded. Preserve the newest history that fits one authenticated v2
 * record; subsequent live events remain unaffected.
 */
function boundedWelcomePayload(
  live: SecureLiveRoom,
  client: SecureClient,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const history = Array.isArray(payload.history) ? payload.history : [];
  const fits = (start: number): boolean => {
    const candidate = {
      ...payload,
      history: history.slice(start),
      ...(start > 0 ? { historyTruncated: true } : {}),
    };
    return fitsSecureRecord(
      client,
      encodeJson({
        v: 2,
        sessionId: live.sessionId,
        seq: client.hostSeq + 1,
        // A real record id has this fixed base64url length; use the same
        // shape while sizing so the test is conservative and deterministic.
        id: "x".repeat(22),
        kind: "welcome",
        payload: candidate,
      }),
    );
  };

  if (fits(0)) return payload;

  let low = 0;
  let high = history.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) high = middle;
    else low = middle + 1;
  }
  return {
    ...payload,
    history: history.slice(low),
    historyTruncated: true,
  };
}

function guestHandoff(room: SecureRoom, id: string) {
  const live = liveAgentConnections.get(room.token);
  if (!live) return;
  for (const peer of live.clients)
    if (peer.memberId === id && peer.ready && !peer.closed) return peer.handoff;
}

function collaborationFor(
  room: SecureRoom,
  member?: RoomMember,
  routing = false,
  conversation = false,
) {
  const agents = roomAgents(room);
  const snapshot = agents.snapshot(routing);
  if (routing && conversation) snapshot.conversation = true;
  else {
    // Older clients cannot decode the reserved host ID. They can still
    // display the final answer on its thread.
    snapshot.exchanges = snapshot.exchanges.filter(
      (e) => e.agentId !== "host-agent",
    );
  }
  return member
    ? {
        ...snapshot,
        ownedAgents: agents.ownedBy(member.id).map((a) => {
          const handoff = a.status === "approved" && guestHandoff(room, a.id);
          return handoff
            ? {
                ...a,
                canSaveContext: true,
                contextSaved: handoff.upToDate,
                contextQueued: handoff.queued,
              }
            : a;
        }),
        agentKey: member.agentKey,
      }
    : snapshot;
}

function broadcastCollaboration(room: SecureRoom, live: SecureLiveRoom) {
  for (const client of live.clients) {
    if (client.roomAgents && !client.participant?.left)
      deliverUpdate(
        live,
        client,
        "collaboration",
        collaborationFor(
          room,
          client.participant,
          client.routing,
          client.conversation,
        ),
      );
  }
}

function broadcastSecure(
  live: SecureLiveRoom,
  kind: string,
  payload: unknown,
): void {
  for (const client of live.clients) {
    if (!client.connector && !client.participant?.left)
      deliverUpdate(live, client, kind, payload);
  }
}

function deliverUpdate(
  live: SecureLiveRoom,
  client: SecureClient,
  kind: string,
  payload: unknown,
) {
  if (!client.ready) {
    const bytes = encodeJson(payload).byteLength;
    if (
      client.initializing.length >= 8 ||
      client.initializingBytes + bytes > 128 * 1024
    ) {
      client.close();
      return;
    }
    client.initializing.push({ kind, payload });
    client.initializingBytes += bytes;
    return;
  }
  void sendSecure(live, client, kind, payload).catch(() => client.close());
}

function cancelClientWork(client: SecureClient): void {
  client.handoff?.cancel();
  client.work.abort();
  for (const release of client.inputLeases) release();
}

async function clientOperation<T>(
  client: SecureClient,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const signal = client.work.signal;
  if (signal.aborted || client.closed) throw new Error("room_client_closed");
  let cancel!: () => void;
  const canceled = new Promise<never>((_, reject) => {
    cancel = () => reject(new Error("room_client_closed"));
  });
  signal.addEventListener("abort", cancel, { once: true });
  const deadline = setTimeout(
    () => client.close(),
    SECURE_ROOM_OPERATION_TIMEOUT_MS,
  );
  try {
    return await Promise.race([run(signal), canceled]);
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", cancel);
  }
}

// Presence only carries the authenticated member's activity, never draft text.
// A missing blur event (e.g. suspended tab) must not leave the indicator on.
function updateTyping(
  live: SecureLiveRoom,
  client: SecureClient,
  typing: boolean,
) {
  const now = Date.now();
  if (
    typing &&
    client.lastTyping !== undefined &&
    now - client.lastTyping < 900
  )
    return;
  clearTimeout(client.typingExpiry);
  if (typing) {
    client.lastTyping = now;
    client.typingExpiry = setTimeout(
      () => updateTyping(live, client, false),
      6000,
    );
    unref(client.typingExpiry);
  }
  if (live.presence.setTyping(client, typing)) {
    broadcastSecure(live, "presence", {
      type: "presence",
      participants: live.presence.list(),
    });
  }
}

async function handleClientRecord(
  live: SecureLiveRoom,
  client: SecureClient,
  record: ClientRecord,
  checkRateLimit: (token: string) => boolean,
  deps: SecureRoomDependencies,
  answerQuestion: Parameters<typeof openSecureRoomSocket>[3],
): Promise<void> {
  if (record.sessionId !== live.sessionId) {
    client.close();
    return;
  }
  if (
    record.seq !== client.clientSeq + 1 ||
    !rememberOnce(client.room.seenClientRecordIds, record.id)
  ) {
    client.close();
    return;
  }
  client.clientSeq = record.seq;

  if (
    getRoom(client.room.token) !== client.room ||
    client.closed ||
    client.participant?.left
  )
    return;
  if (record.kind === "typing") {
    const input = record.payload;
    if (
      !client.typingSupported ||
      !isObject(input) ||
      typeof input.typing !== "boolean"
    ) {
      client.close();
      return;
    }
    updateTyping(live, client, input.typing);
    return;
  }
  if (record.kind === "agent_activity") {
    const input = record.payload;
    if (
      !client.activitySupported ||
      !isObject(input) ||
      !validId(input.questionId) ||
      !isAgentActivity(input.status)
    ) {
      client.close();
      return;
    }
    if (
      roomAgents(client.room).reportActivity(
        client.memberId,
        input.questionId,
        input.status,
      )
    ) {
      const browsers = liveSecureRooms.get(client.room.token);
      if (browsers) broadcastCollaboration(client.room, browsers);
    }
    return;
  }
  if (record.kind === "agent_context_result") {
    const { payload } = record;
    if (
      !client.connector ||
      !client.handoff ||
      !isObject(payload) ||
      !validId(payload.requestId) ||
      typeof payload.ok !== "boolean"
    ) {
      client.close();
      return;
    }
    if (client.handoff.confirm(payload.requestId, payload.ok, payload.code)) {
      const browsers = liveSecureRooms.get(client.room.token);
      if (browsers) broadcastCollaboration(client.room, browsers);
    }
    return;
  }
  if (record.kind === "agent_ping" || record.kind === "agent_disconnect") {
    if (!client.connector) client.close();
    else if (record.kind === "agent_disconnect")
      roomAgents(client.room).remove(client.memberId);
    else {
      // Keep silent, connected agents recoverable after a crash. Offline
      // agents retain their original absolute expiry through every write.
      if (Date.now() - (lastCheckpoint.get(client.room) ?? 0) >= 60 * 60_000)
        checkpoint(client.room);
      await sendSecure(live, client, "agent_pong", {});
    }
    return;
  }
  const isAgentReply =
    record.kind === "agent_reply" || record.kind === "agent_decline";
  if (client.connector || isAgentReply) {
    if (!client.connector || !isAgentReply) {
      client.close();
      return;
    }
    const id = payloadString(record.payload, "id");
    if (!validId(id)) {
      client.close();
      return;
    }
    const ok = roomAgents(client.room).reply(
      client.memberId,
      id,
      payloadString(record.payload, "text"),
      record.kind === "agent_decline",
    );
    await sendSecure(live, client, "response", {
      requestId: id,
      ok,
      ...(!ok && { code: "turn_closed" }),
    });
    return;
  }
  if (record.kind === "save_agent_context") {
    const { participant, room } = client;
    const { payload } = record;
    if (
      !participant ||
      !isObject(payload) ||
      !validId(payload.requestId) ||
      !validId(payload.agentId)
    ) {
      client.close();
      return;
    }
    // The browser supplies no recap text, destination path or session ID.
    // Room administration does not confer ownership over a guest.
    const own = roomAgents(room)
      .ownedBy(participant.id)
      .some((a) => a.id === payload.agentId && a.status === "approved");
    const destination = own && guestHandoff(room, payload.agentId);
    const requestId = payload.requestId;
    const wasQueued = destination && destination.queued;
    const result = destination
      ? destination.request()
      : Promise.resolve("context_unavailable");
    // Release the input queue while waiting, including for concurrent saves
    // on Leave. Use the same authenticated membership for the receipt.
    void result
      .then((status) => {
        if (client.closed || participant.left || getRoom(room.token) !== room)
          return;
        const ok = status === "saved";
        if (ok || status === "context_writer_busy" || wasQueued)
          broadcastCollaboration(room, live);
        return sendSecure(live, client, "response", {
          requestId,
          ok,
          ...(!ok && { code: status }),
        });
      })
      .catch(() => client.close());
    return;
  }
  if (record.kind === "host_decision") {
    const { participant, room } = client;
    const payload = record.payload;
    if (!isObject(payload) || !validId(payload.requestId)) {
      client.close();
      return;
    }
    // Never use a supplied name, participant id or agent capability as host proof.
    const ok =
      client.hostApprovals &&
      !!participant &&
      validId(payload.agentId) &&
      typeof payload.approve === "boolean" &&
      roomAgents(room).decideRequest(
        participant.id,
        payload.agentId,
        payload.approve,
        payload.code,
      );
    await sendSecure(live, client, "response", {
      requestId: payload.requestId,
      ok,
      ...(!ok && { code: "approval_unavailable" }),
    });
    return;
  }
  if (record.kind === "leave_room" || record.kind === "remove_my_agent") {
    const { participant, room } = client;
    const payload = record.payload;
    if (!participant || !isObject(payload) || !validId(payload.requestId)) {
      client.close();
      return;
    }
    const agents = roomAgents(room);
    if (record.kind === "remove_my_agent") {
      const ok =
        validId(payload.agentId) &&
        agents.removeOwned(payload.agentId, participant.id);
      await sendSecure(live, client, "response", {
        requestId: payload.requestId,
        ok,
        ...(!ok && { code: "agent_unavailable" }),
      });
      return;
    }
    // Revoke the grant synchronously before closing any sockets. A newly joining
    // connector cannot win a race against a confirmed departure.
    roomMembers(room).leave(participant);
    try {
      agents.leaveMember(participant.id);
    } catch (error) {
      // Cancel work in every tab, even though no tab can get a receipt yet.
      for (const peer of live.clients)
        if (peer.participant === participant) peer.close();
      throw error;
    }
    for (const peer of live.clients) {
      if (peer.participant !== participant) continue;
      cancelClientWork(peer);
      if (peer !== client)
        void sendSecure(live, peer, "participant_left", {}).then(
          () => peer.close(),
          () => peer.close(),
        );
    }
    await sendSecure(live, client, "response", {
      requestId: payload.requestId,
      ok: true,
    });
    client.close();
    return;
  }
  if (
    record.kind === "ask_agent" ||
    record.kind === "stop_discussion" ||
    record.kind === "room_message" ||
    record.kind === "pause_my_agent"
  ) {
    const payload = record.payload;
    if (
      !client.roomAgents ||
      !isObject(payload) ||
      !validId(payload.requestId)
    ) {
      client.close();
      return;
    }
    let result: { ok: boolean; value?: { id: string }; code?: string };
    try {
      const agents = roomAgents(client.room);
      if (record.kind === "room_message" || record.kind === "pause_my_agent") {
        const member = client.participant;
        if (!client.routing || !member) throw new Error("routing_unsupported");
        if (record.kind === "pause_my_agent") {
          if (
            !validId(payload.agentId) ||
            typeof payload.paused !== "boolean" ||
            !agents.pauseOwned(payload.agentId, member.id, payload.paused)
          )
            throw new Error("agent_unavailable");
          result = { ok: true };
        } else {
          const room = client.room;
          const id = await routeMessage(
            agents,
            { ...member, name: client.name },
            live.presence.list(),
            payload,
            () => checkRateLimit(room.token),
            (message, messageId) =>
              clientOperation(client, (signal) =>
                (deps.postToRoom ?? postToRoom)(
                  room,
                  "[" + client.name + "]\n" + message,
                  { messageId },
                  signal,
                  deps,
                  client.name,
                ),
              ),
            (message) =>
              requestRoomAttention(
                room.agentId,
                room.token,
                "host-mention",
                {
                  kind: "mention",
                  room: room.label,
                  from: client.name,
                  text: message.slice(0, 1000),
                },
                () => {},
              ),
            consultHost(roomHost(deps, room)),
            client.conversation ? roomHost(deps, room) : undefined,
          );
          result = { ok: true, value: { id } };
        }
      } else if (record.kind === "stop_discussion") {
        result =
          validId(payload.discussionId) && agents.stop(payload.discussionId)
            ? { ok: true }
            : { ok: false, code: "turn_closed" };
      } else {
        if (
          !validId(payload.agentId) ||
          (payload.partnerId !== undefined && !validId(payload.partnerId))
        )
          throw new Error("invalid_question");
        const id = agents.ask(
          payload.agentId,
          payload.text,
          client.name,
          payload.partnerId,
          { admit: () => checkRateLimit(client.room.token) },
        );
        result = { ok: true, value: { id } };
      }
    } catch (error) {
      result = {
        ok: false,
        code:
          error instanceof Error && /^[a-z_]{1,40}$/.test(error.message)
            ? error.message
            : "request_failed",
      };
    }
    await sendSecure(live, client, "response", {
      requestId: payload.requestId,
      ...result,
    });
    return;
  }
  // Delivery stays on the ordinary room path. The private alert adds no agent turn.
  const alertHostMention = (message: string) => {
    if (
      getRoom(client.room.token) !== client.room ||
      !mentionsParticipant(
        message,
        client.room.hostName ?? "Host",
        live.presence.list().map((p) => p.name),
      )
    )
      return;
    requestRoomAttention(
      client.room.agentId,
      client.room.token,
      "host-mention",
      {
        kind: "mention",
        room: client.room.label,
        from: client.name,
        text: message.slice(0, 1000),
      },
      () => {},
    );
  };
  if (
    record.kind.startsWith("image_") ||
    record.kind === "submission_status" ||
    (record.kind === "message" &&
      isObject(record.payload) &&
      record.payload.submissionKey !== undefined)
  ) {
    if (
      !client.images ||
      !isObject(record.payload) ||
      !validId(record.payload.requestId)
    ) {
      client.close();
      return;
    }
    const requestId = record.payload.requestId;
    try {
      let value: unknown;
      switch (record.kind) {
        case "image_begin":
          value = beginImage(client.room, client.memberId, record.payload);
          break;
        case "image_chunk":
          value = appendImage(client.room, client.memberId, record.payload);
          break;
        case "image_finish":
          value = finishImage(client.room, client.memberId, record.payload);
          break;
        case "image_cancel":
          value = cancelImage(client.room, client.memberId, record.payload);
          break;
        case "image_read":
          if (Date.now() - client.readWindow > 60_000) {
            client.readWindow = Date.now();
            client.readBytes = 0;
          }
          if (client.readBytes >= 16 * 1024 * 1024)
            throw new Error("read_rate_limited");
          value = readImage(client.room, record.payload);
          client.readBytes += 24 * 1024;
          break;
        case "submission_status":
          value = submissionStatus(client.room, record.payload.submissionKey);
          break;
        default:
          if (roomAgents(client.room).paused) throw new Error("agent_paused");
          value = await submitRoomMessage(
            client.room,
            client.memberId,
            client.name,
            record.payload,
            () => checkRateLimit(client.room.token),
            async (text, options, signal) => {
              await (deps.postToRoom ?? postToRoom)(
                client.room,
                text,
                options,
                signal,
                deps,
                client.name,
              );
              alertHostMention(payloadString(record.payload, "message") ?? "");
            },
          );
      }
      if (!client.closed)
        await sendSecure(live, client, "response", {
          requestId,
          ok: true,
          value,
        });
    } catch (cause) {
      const code =
        cause instanceof Error && /^[a-z_]{1,40}$/.test(cause.message)
          ? cause.message
          : "request_failed";
      if (!client.closed)
        await sendSecure(live, client, "response", {
          requestId,
          ok: false,
          code,
        });
    }
    return;
  }

  if (record.kind === "message") {
    if (roomAgents(client.room).paused) return;
    if (!checkRateLimit(client.room.token)) return;
    const message = payloadString(record.payload, "message")?.trim() ?? "";
    if (!message) return;
    await clientOperation(client, (signal) =>
      (deps.postToRoom ?? postToRoom)(
        client.room,
        `[${client.name}]\n${message}`,
        undefined,
        signal,
        deps,
        client.name,
      ),
    );
    alertHostMention(message);
    return;
  }

  // Anyone can answer a shared information request. IDs come from the
  // sanitized snapshot/stream. Paseo rechecks the live question and choices.
  const questionId = payloadString(record.payload, "questionId");
  const requestId = payloadString(record.payload, "requestId");
  const actionId =
    record.kind === "answer" ? payloadString(record.payload, "actionId") : null;
  const answers =
    record.kind === "answer_prompts" ? payloadAnswers(record.payload) : null;
  const response = actionId ? { actionId } : answers ? { answers } : null;
  const accepted =
    questionId && live.questionIds.has(questionId) && response
      ? await clientOperation(client, (signal) =>
          answerQuestion(client.room, questionId, response, signal),
        ).catch(() => false)
      : false;
  if (accepted && questionId && live.questionIds.delete(questionId)) {
    broadcastSecure(live, "event", {
      type: "stream",
      event: { type: "permission_resolved", requestId: questionId },
    });
  }
  if (validId(requestId) && !client.closed) {
    await sendSecure(live, client, "response", {
      requestId,
      ok: accepted,
      ...(accepted ? {} : { code: "answer_rejected" }),
    });
  }
}

export async function openSecureRoomSocket(
  requestPath: string,
  socket: RoomSocket,
  checkRateLimit: (token: string) => boolean,
  answerQuestion: (
    room: SecureRoom,
    questionId: string,
    payload: { actionId?: string; answers?: RoomQuestionResponse["answers"] },
    signal?: AbortSignal,
  ) => Promise<boolean>,
  deps: SecureRoomDependencies = defaultDependencies,
): Promise<boolean> {
  const url = new URL(requestPath, "http://paseo-rooms.invalid");
  const match = url.pathname.match(/^\/v2\/rooms\/([^/]+)\/ws$/);
  const room = match ? getSecureRoomFromPath(match[1]) : undefined;
  if (!room) return false;

  const pendingCount = pendingHandshakes.get(room.token) ?? 0;
  if (!hasSecureRoomCapacity(room.token)) {
    socket.close(1013, "room busy");
    return true;
  }
  if (
    pendingCount >= MAX_PENDING_HANDSHAKES_PER_ROOM ||
    [...pendingHandshakes.values()].reduce((sum, count) => sum + count, 0) >=
      128
  ) {
    socket.close(1013, "room busy");
    return true;
  }
  pendingHandshakes.set(room.token, pendingCount + 1);
  const opening = pendingSockets.get(room.token) ?? new Set<RoomSocket>();
  opening.add(socket);
  pendingSockets.set(room.token, opening);
  let releasedPending = false;
  const handshakeTimeout = setTimeout(() => {
    if (!releasedPending) socket.close(1008, "handshake timeout");
  }, HANDSHAKE_TIMEOUT_MS);
  const releasePending = () => {
    if (releasedPending) return;
    releasedPending = true;
    clearTimeout(handshakeTimeout);
    opening.delete(socket);
    if (!opening.size) pendingSockets.delete(room.token);
    const remaining = (pendingHandshakes.get(room.token) ?? 1) - 1;
    if (remaining > 0) pendingHandshakes.set(room.token, remaining);
    else pendingHandshakes.delete(room.token);
  };

  const transport = secureTransport(socket);
  let admittedRoom: SecureLiveRoom | null = null;
  let client: SecureClient | null = null;
  let admissionStarted = false;
  let settleAdmission = () => {};
  const pending: Array<string | ArrayBuffer> = [];
  let pendingBytes = 0;
  const removeClient = () => {
    settleAdmission();
    const leaving = client;
    const live = admittedRoom;
    if (leaving) cancelClientWork(leaving);
    if (!leaving || !live?.clients.delete(leaving)) return;
    // Let interrupted peers recover before a deferred upgrade can restart us.
    if (getRoom(room.token) === room && !leaving.participant?.left)
      reconnectUntil = Date.now() + 60_000;
    leaving.closed = true;
    clearTimeout(leaving.typingExpiry);
    if (leaving.participant) leaving.participant.connections--;
    if (leaving.connector) roomAgents(room).detach(leaving.memberId, leaving);
    else disconnectAttachments(room, leaving.memberId);
    if (live.presence.leave(leaving)) {
      broadcastSecure(live, "presence", {
        type: "presence",
        participants: live.presence.list(),
      });
    }
    if (live.clients.size === 0) retireLiveSecureRoom(room.token, live);
  };
  let onPlaintext = (data: string | ArrayBuffer): void => {
    const bytes = recordByteLength(data);
    if (
      pending.length >= MAX_PENDING_APP_RECORDS ||
      bytes > MAX_APP_RECORD_BYTES ||
      pendingBytes + bytes > MAX_PENDING_APP_BYTES
    ) {
      socket.close(1009, "too many pre-admission records");
      return;
    }
    pendingBytes += bytes;
    pending.push(data);
  };

  socket.onMessage((raw) => {
    try {
      const outer = parseV2OuterRecord(raw);
      if (!outer) {
        socket.close(1003, "invalid v2 record");
        return;
      }
      deliverOuterRecord(transport, outer);
    } catch {
      socket.close(1003, "invalid v2 record");
    }
  });
  socket.onClose(() => transport.onclose?.(1000, "closed"));
  socket.onClose(releasePending);
  socket.onClose(removeClient);

  let channel: EncryptedChannel;
  try {
    channel = await createDaemonChannel(transport, room.hostKeyPair, {
      onmessage(data) {
        onPlaintext(data);
      },
      onclose() {
        removeClient();
      },
      onerror() {
        client?.close();
      },
    });
  } catch (error) {
    releasePending();
    throw error;
  }
  const admit = async (data: string | ArrayBuffer): Promise<void> => {
    const join = parseJoinRecord(data);
    if (
      join?.resumeAgent &&
      !roomAgents(room).canResume(join.resumeAgent, join.inviteSecret)
    ) {
      // Only a rejection authenticated by the pinned host ends a retry series.
      // Never downgrade a stale ticket into a fresh registration.
      if (checkpointRetries.has(room)) return channel.close();
      await channel.send(
        encodeJson({
          v: 2,
          sessionId: randomId(),
          seq: 1,
          id: randomId(),
          kind: "agent_revoked",
          payload: {},
        }),
      );
      channel.close();
      return;
    }
    const name = sanitizeParticipantName(join?.displayName);
    const agentOwner = join?.ownerKey
      ? membersByRoom.get(room)?.agentOwner(join.ownerKey)
      : undefined;
    const ownerName =
      agentOwner?.name ?? sanitizeParticipantName(join?.ownerName);
    if (
      !join ||
      !name ||
      (join.kind === "join_agent" && !ownerName) ||
      !join.joinAttemptId ||
      join.joinAttemptId.length > 64 ||
      (!join.resumeAgent &&
        (join.ownerKey
          ? !agentOwner ||
            !timingSafeEqual(join.inviteSecret, agentOwner.agentKey)
          : !timingSafeEqual(join.inviteSecret, room.inviteSecret))) ||
      !rememberOnce(room.seenJoinAttemptIds, join.joinAttemptId)
    ) {
      channel.close(1008, "unauthorized");
      return;
    }

    if (getRoom(room.token) !== room) {
      channel.close();
      return;
    }
    if (!hasSecureRoomCapacity(room.token)) {
      channel.close(1013, "room busy");
      return;
    }

    // A previous live room can be retired while this socket is handshaking.
    const live = getLiveSecureRoom(room, join.kind === "join_agent");
    admittedRoom = live;
    const controls =
      join.kind === "join" &&
      isObject(join.capabilities) &&
      join.capabilities.participantControls === true;
    const participant = controls
      ? roomMembers(room).join(
          guestName(room, name),
          join.participantSecret,
          (id) => (agentsByRoom.get(room)?.ownedBy(id).length ?? 0) > 0,
        )
      : undefined;
    if (participant === null) {
      if (!checkpointRetries.has(room))
        await channel.send(
          encodeJson({
            v: 2,
            sessionId: live.sessionId,
            seq: 1,
            id: randomId(),
            kind: "participant_left",
            payload: {},
          }),
        );
      channel.close();
      if (!live.clients.size) retireLiveSecureRoom(room.token, live);
      return;
    }
    // Atomically persist the join replay window and any new browser identity
    // before issuing a welcome under the durable host key.
    try {
      checkpoint(room);
    } catch (error) {
      if (participant) participant.connections--;
      if (!live.clients.size) retireLiveSecureRoom(room.token, live);
      throw error;
    }
    const hostApprovals =
      !!participant &&
      !!join.hostTicket &&
      authorizeHost(room, participant, join.hostTicket);
    if (participant && hostApprovals && room.hostName)
      participant.name = room.hostName;
    client = {
      socket,
      channel,
      room,
      memberId: join.resumeAgent ?? randomId(),
      participant,
      hostApprovals,
      name:
        hostApprovals && room.hostName
          ? room.hostName
          : guestName(
              room,
              participant?.name ?? name,
              join.kind === "join_agent",
            ),
      connector: join.kind === "join_agent",
      activitySupported:
        join.kind === "join_agent" &&
        isObject(join.capabilities) &&
        join.capabilities.agentActivity === true,
      typingSupported:
        !!participant &&
        isObject(join.capabilities) &&
        join.capabilities.typing === true,
      conversation:
        !!participant &&
        isObject(join.capabilities) &&
        join.capabilities.conversation === true,
      routing:
        !!participant &&
        isObject(join.capabilities) &&
        join.capabilities.routing === true,
      roomAgents:
        join.kind === "join" &&
        isObject(join.capabilities) &&
        join.capabilities[ROOM_AGENTS_CAPABILITY] === true,
      clientSeq: 0,
      hostSeq: 0,
      images:
        isObject(join.capabilities) &&
        join.capabilities[IMAGE_CAPABILITY] === true,
      readWindow: Date.now(),
      readBytes: 0,
      ready: false,
      closed: false,
      work: new AbortController(),
      inputLeases: new Set(),
      output: Promise.resolve(),
      outputCount: 0,
      outputBytes: 0,
      initializing: [],
      initializingBytes: 0,
      close() {
        if (this.closed) return;
        this.closed = true;
        cancelClientWork(this);
        channel.close(1000, "closed");
      },
    };
    let initialized!: () => void;
    const barrier = new Promise<void>((resolve) => {
      initialized = resolve;
    });
    settleAdmission = initialized;
    const activeClient = client;
    let input = barrier;
    let queued = 0;
    let queuedBytes = 0;
    onPlaintext = (next) => {
      if (activeClient.closed || activeClient.work.signal.aborted) return;
      const bytes = recordByteLength(next);
      if (
        queued >= 4 ||
        queuedBytes + bytes > 128 * 1024 ||
        totalQueuedInputs >= 128 ||
        totalQueuedBytes + bytes > 4 * 1024 * 1024
      ) {
        client?.close();
        return;
      }
      const record = parseClientRecord(next);
      if (!record || !client) {
        client?.close();
        return;
      }
      queued++;
      queuedBytes += bytes;
      totalQueuedInputs++;
      totalQueuedBytes += bytes;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        activeClient.inputLeases.delete(release);
        queued--;
        queuedBytes -= bytes;
        totalQueuedInputs--;
        totalQueuedBytes -= bytes;
      };
      activeClient.inputLeases.add(release);
      input = input
        .then(() => {
          if (
            activeClient.closed ||
            activeClient.work.signal.aborted ||
            getRoom(room.token) !== room
          )
            return;
          return handleClientRecord(
            live,
            activeClient,
            record,
            checkRateLimit,
            deps,
            answerQuestion,
          );
        })
        .catch(() => client?.close())
        .finally(release);
    };
    live.clients.add(client);
    // Agent connections use a distinct admission record. Do not fetch a daemon
    // snapshot, join browser presence, or queue room events for this role.
    if (client.connector && ownerName) {
      connectorSources.set(room, {
        deps,
        rateLimit: checkRateLimit,
      });
      const longTurns =
        isObject(join.capabilities) && join.capabilities.conversation === true;
      const send = (kind: string, payload: unknown) => {
        if (
          !longTurns &&
          kind === "agent_question" &&
          isObject(payload) &&
          typeof payload.text === "string" &&
          payload.text.length > MAX_LEGACY_AGENT_TURN
        ) {
          const suffix = "… [Open the room for the full message]";
          payload = {
            ...payload,
            text:
              payload.text
                .slice(0, MAX_LEGACY_AGENT_TURN - suffix.length)
                .replace(/[\uD800-\uDBFF]$/, "") + suffix,
          };
        }
        void sendSecure(live, activeClient, kind, payload).catch(() =>
          activeClient.close(),
        );
      };
      const close = () => activeClient.close();
      if (
        isObject(join.capabilities) &&
        join.capabilities.returnContext === true
      )
        client.handoff = new GuestHandoff(send);
      const resumeKey = join.resumeAgent
        ? join.inviteSecret
        : isObject(join.capabilities) && join.capabilities.agentResume === true
          ? crypto.randomBytes(32).toString("base64url")
          : undefined;
      const roster = roomAgents(room);
      const resumed = join.resumeAgent
        ? roster.resume(
            join.resumeAgent,
            join.inviteSecret,
            client,
            send,
            close,
            !!client.handoff,
          )
        : undefined;
      const { pairingCode, status } =
        resumed ??
        roster.register(
          client.memberId,
          client.name,
          agentOwner ? ownerName : guestName(room, ownerName),
          send,
          close,
          agentOwner?.id,
          resumeKey ? { key: resumeKey, link: client } : undefined,
          !!client.handoff,
        );
      if (agentOwner) {
        roomMembers(room).useAgentKey(agentOwner);
        const browsers = liveSecureRooms.get(room.token);
        if (browsers) broadcastCollaboration(room, browsers);
      }
      const welcome = sendSecure(live, client, "agent_welcome", {
        agentId: client.memberId,
        ...(client.handoff && { returnContext: true }),
        ...(client.activitySupported && { agentActivity: true }),
        status,
        roomLabel: room.label,
        pairingCode,
        ...(resumeKey && { resumeKey }),
        ...(resumed?.pending && { pendingId: resumed.pending.id }),
        ...(resumed?.lastAccepted && { lastAccepted: resumed.lastAccepted }),
      });
      if (resumed?.pending) send("agent_question", resumed.pending);
      await welcome;
      client.ready = true;
      if (client.handoff && !client.closed) {
        client.handoff.update(roster.snapshot(true), client.memberId);
        const browsers = liveSecureRooms.get(room.token);
        if (browsers) broadcastCollaboration(room, browsers);
      }
      releasePending();
      initialized();
      return;
    }
    live.presence.join(
      client,
      client.name,
      participant?.id,
      !!room.hostName && client.hostApprovals,
    );
    if (!live.unsubscribe && !live.subscribing) {
      const project = publicRoomStream(room.agentId, live.questionIds);
      live.subscribing = deps
        .subscribeAgent(room.agentId, ({ event, timestamp }) => {
          if (liveSecureRooms.get(room.token) !== live) return;
          if (requiresRoomSnapshot(event)) {
            // A reconnect can start before the old sockets report closure.
            retireLiveSecureRoom(room.token, live);
            for (const member of live.clients) member.close();
            return;
          }
          for (const publicEvent of project(event)) {
            const projected =
              isObject(publicEvent) && publicEvent.type === "timeline"
                ? {
                    ...publicEvent,
                    item: decorateRoomItem(room, publicEvent.item),
                  }
                : publicEvent;
            if (isObject(projected) && projected.type === "timeline")
              rememberSharedText(room, projected.item);
            broadcastSecure(live, "event", {
              type: "stream",
              event: projected,
              timestamp,
            });
          }
        })
        .then((unsubscribe) => {
          if (
            liveSecureRooms.get(room.token) !== live ||
            !live.clients.size ||
            getRoom(room.token) !== room
          ) {
            unsubscribe();
            return;
          }
          live.unsubscribe = unsubscribe;
        })
        .finally(() => {
          live.subscribing = null;
        });
    }
    if (live.subscribing) await live.subscribing;
    if (
      client.closed ||
      getRoom(room.token) !== room ||
      liveSecureRooms.get(room.token) !== live
    )
      return;

    const snapshot = await roomSnapshot(
      room,
      live.presence.list(),
      deps,
      live.questionIds,
    );
    if (client.closed || participant?.left) return;
    const welcomePayload = boundedWelcomePayload(live, client, {
      ...(client.hostApprovals &&
        participant && {
          hostApprovals: roomAgents(room).hostRequests(participant.id),
        }),
      ...(participant && {
        participant: {
          id: participant.id,
          secret: participant.secret,
          agentKey: participant.agentKey,
        },
      }),
      memberId: client.memberId,
      resumeSecret: null,
      nextClientSeq: 1,
      capabilities: {
        [ANSWER_RECEIPTS_CAPABILITY]: true,
        ...(participant && { participantControls: true }),
        ...(client.typingSupported && { typing: true }),
        ...(client.roomAgents ? { [ROOM_AGENTS_CAPABILITY]: true } : {}),
        ...(client.images ? { [IMAGE_CAPABILITY]: true } : {}),
      },
      ...snapshot,
      ...(client.roomAgents
        ? {
            collaboration: collaborationFor(
              room,
              participant,
              client.routing,
              client.conversation,
            ),
          }
        : {}),
    });
    await sendSecure(live, client, "welcome", welcomePayload);
    if (getRoom(room.token) !== room || client.closed) {
      client.close();
      return;
    }
    const flushing = client.initializing
      .splice(0)
      .map((update) => sendSecure(live, client!, update.kind, update.payload));
    client.ready = true;
    await Promise.all(flushing);
    releasePending();
    initialized();
    client.initializingBytes = 0;
    broadcastSecure(live, "presence", {
      type: "presence",
      participants: live.presence.list(),
    });
  };

  onPlaintext = (data) => {
    if (admissionStarted) {
      socket.close(1008, "duplicate join");
      return;
    }
    admissionStarted = true;
    void admit(data).catch(() => {
      if (!client?.closed) channel.close(1011, "join failed");
    });
  };
  for (const data of pending.splice(0)) onPlaintext(data);
  return true;
}

// Access has already been revoked by deleteRoom. Cancel inputs and skip all
// unsent updates. Only this empty terminal record may follow an in-flight write.
async function notifyRevocation(live: SecureLiveRoom, client: SecureClient) {
  client.closed = true;
  cancelClientWork(client);
  await client.output;
  await client.channel.send(
    encodeJson({
      v: 2,
      sessionId: live.sessionId,
      seq: ++client.hostSeq,
      id: randomId(),
      kind: ROOM_REVOKED,
      payload: {},
    }),
  );
}

export async function closeSecureRoom(
  token: string,
  room = getRoom(token),
  reason: "shutdown" | "revoked" = "shutdown",
): Promise<void> {
  if (room && isSecureRoom(room)) {
    for (const controller of directTurns.get(room) ?? []) controller.abort();
    agentsByRoom.get(room)?.endConversations();
  }
  const notifying = new Map<RoomSocket, SecureClient>();
  const writes: Promise<void>[] = [];
  for (const live of [
    liveSecureRooms.get(token),
    liveAgentConnections.get(token),
  ]) {
    if (!live) continue;
    retireLiveSecureRoom(token, live);
    for (const client of live.clients) {
      if (reason === "revoked" && client.ready && !client.closed) {
        notifying.set(client.socket, client);
        writes.push(notifyRevocation(live, client));
      } else client.close();
    }
  }
  if (reason === "revoked" && room && isSecureRoom(room)) {
    const roster = agentsByRoom.get(room);
    if (roster)
      for (const agent of roster.registrations()) roster.remove(agent.id);
  }
  for (const socket of pendingSockets.get(token) ?? [])
    if (!notifying.has(socket)) socket.close(1000, "room closed");
  clearRoomAttention(token);
  if (!writes.length) return;

  // A stalled relay must never hold up revocation. A failed delivery is
  // indistinguishable from temporary loss at the guest, so do not send a
  // terminal WebSocket close code that an untrusted relay could forge.
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled(writes),
      new Promise<void>((resolve) => {
        deadline = setTimeout(resolve, 1_000);
      }),
    ]);
  } finally {
    clearTimeout(deadline);
    for (const client of notifying.values()) client.channel.close();
  }
}

function getSecureRoomFromPath(token: string): SecureRoom | undefined {
  const room = getRoomForSecurePath(token);
  return room && isSecureRoom(room) ? room : undefined;
}

function getRoomForSecurePath(token: string): AnyRoom | undefined {
  return getRoom(token);
}
