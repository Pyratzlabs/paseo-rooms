import { clearRoomAttention, requestRoomAttention } from "./room-attention.js";
import { randomUUID } from "node:crypto";
import { MAX_AGENT_ANSWER } from "../shared/room-agents.js";
import { isObject, validId } from "../shared/room-attachments.js";
import {
  createConsultationEngine,
  consultationModelForSource,
  listConsultationExcerpts,
} from "./agent-consultation.js";
import { connectAgentChannel, parseAgentInvitation } from "./agent-channel.js";

type Engine = Awaited<ReturnType<typeof createConsultationEngine>>;
type Channel = Awaited<ReturnType<typeof connectAgentChannel>>;
type Question = {
  id: string;
  text: string;
  askedBy: string;
  state:
    "pending" | "sending" | "unconfirmed" | "answered" | "declined" | "closed";
  answer?: string;
  savedQuestion?: boolean;
  savedAnswer?: boolean;
};
interface LocalConsultation {
  id: string;
  sourceAgentId: string;
  name: string;
  ownerName: string;
  roomLabel: string;
  autoReply: boolean;
  pairingCode?: string;
  status: "connecting" | "pending" | "approved" | "disconnected";
  reconnecting?: boolean;
  recap?: "saved" | "failed";
  error?: string;
  questions: Question[];
}
interface Entry {
  view: LocalConsultation;
  engine?: Engine;
  channel?: Channel;
  abort: AbortController;
  inference: Map<string, AbortController>;
}
const entries = new Map<string, Entry>();
function fail(code: string): never {
  throw new Error(code);
}
function bounded(value: unknown, max: number): value is string {
  return (
    typeof value === "string" && value.trim().length > 0 && value.length <= max
  );
}
function name(value: unknown): value is string {
  return bounded(value, 40) && !/[\u0000-\u001f\u007f]/u.test(value);
}
function cancel(entry: Entry, id: string) {
  clearRoomAttention(entry.view.id, id);
  entry.inference.get(id)?.abort();
  const question = entry.view.questions.find((q) => q.id === id);
  if (question?.state === "pending" || question?.state === "sending")
    question.state = "closed";
}
function disconnected(entry: Entry, error?: string) {
  const view = entry.view;
  if (view.status === "disconnected") return;
  view.status = "disconnected";
  delete view.reconnecting;
  clearRoomAttention(view.id);
  view.error = error;
  delete view.pairingCode;
  for (const q of view.questions) {
    if (q.state === "pending") cancel(entry, q.id);
    else if (q.state === "sending") q.state = "unconfirmed";
  }
  entry.abort.abort();
  delete entry.channel;
  entry.engine?.close();
}
async function release(entry: Entry, q: Question, text?: string) {
  if (
    entry.view.status !== "approved" ||
    q.state !== "pending" ||
    !entry.channel
  )
    fail("question_unavailable");
  if (text !== undefined && !bounded(text, MAX_AGENT_ANSWER))
    fail("invalid_reply");
  q.state = "sending";
  clearRoomAttention(entry.view.id, q.id);
  const receipt = await entry.channel.release(q.id, text);
  if (receipt === "unconfirmed") {
    // A prior authenticated cancellation is definitive even if the receipt was lost.
    if (q.state === "sending") q.state = "unconfirmed";
  } else if (receipt === "rejected") q.state = "closed";
  else if (text === undefined) q.state = "declined";
  else {
    q.state = "answered";
    q.answer = text;
    entry.engine?.record(q.text, text);
  }
}
async function receiveQuestion(
  entry: Entry,
  id: string,
  text: string,
  askedBy: string,
  peers?: string[],
  context?: string,
) {
  if (
    entry.view.status !== "approved" ||
    entry.view.questions.some((q) => q.id === id)
  )
    return;
  const questions = entry.view.questions;
  const outstanding = (q: Question) =>
    q.state === "pending" || q.state === "sending";
  if (questions.filter(outstanding).length >= 4) {
    disconnected(
      entry,
      "Too many unanswered questions. Reconnect to continue.",
    );
    return;
  }
  if (questions.length >= 48)
    questions.splice(
      questions.findIndex((q) => !outstanding(q)),
      1,
    );
  const q: Question = { id, text, askedBy, state: "pending" };
  entry.view.questions.push(q);
  const controller = new AbortController();
  entry.inference.set(id, controller);
  try {
    const reply =
      entry.view.autoReply &&
      (await entry.engine?.answer(
        text,
        AbortSignal.any([
          controller.signal,
          entry.abort.signal,
          AbortSignal.timeout(45_000),
        ]),
        peers,
        undefined,
        { agentName: entry.view.name, askedBy, context },
      ));
    if (
      reply &&
      !controller.signal.aborted &&
      entry.view.status === "approved" &&
      q.state === "pending"
    )
      await release(entry, q, reply);
  } catch {
    /* Leave the question open for its owner to review locally. */
  } finally {
    if (
      !controller.signal.aborted &&
      entry.view.status === "approved" &&
      q.state === "pending"
    ) {
      requestRoomAttention(
        entry.view.sourceAgentId,
        entry.view.id,
        q.id,
        {
          kind: "question",
          room: entry.view.roomLabel,
          from: q.askedBy,
          text: q.text,
        },
        (response) =>
          release(
            entry,
            q,
            response.action === "answer" ? response.text.trim() : undefined,
          ),
      );
    }
    entry.inference.delete(id);
  }
}
export async function attachConsultation(
  body: Record<string, unknown>,
  defaultRelay: string,
  createEngine = createConsultationEngine,
  connect = connectAgentChannel,
) {
  const {
    name: alias,
    ownerName,
    approvedNotes,
    sourceAgentId,
    inviteUrl,
  } = body;
  if (
    !name(alias) ||
    !name(ownerName) ||
    !bounded(sourceAgentId, 256) ||
    typeof approvedNotes !== "string" ||
    approvedNotes.length > 6000 ||
    typeof inviteUrl !== "string" ||
    (body.autoReply !== undefined && typeof body.autoReply !== "boolean") ||
    (body.useModel !== undefined && typeof body.useModel !== "boolean")
  )
    fail("invalid_consultation");
  const invitation = parseAgentInvitation(inviteUrl, defaultRelay);
  if (entries.size >= 12) fail("consultation_limit");
  const id = randomUUID();
  const entry: Entry = {
    view: {
      id,
      autoReply: body.autoReply !== false,
      name: alias.trim(),
      ownerName: ownerName.trim(),
      sourceAgentId,
      roomLabel: "",
      status: "connecting",
      questions: [],
    },
    abort: new AbortController(),
    inference: new Map(),
  };
  entries.set(id, entry);
  try {
    const engine = await createEngine(
      sourceAgentId,
      approvedNotes,
      body.useModel === true,
    );
    if (entry.abort.signal.aborted) {
      engine.close();
      fail("disconnected");
    }
    entry.engine = engine;
    const channel = await connect(
      invitation,
      entry.view.name,
      entry.view.ownerName,
      {
        welcome(label, code) {
          entry.view.status = "pending";
          entry.view.roomLabel = label;
          entry.view.pairingCode = code;
        },
        approve() {
          entry.view.status = "approved";
          delete entry.view.pairingCode;
        },
        question(questionId, text, by, peers, context) {
          void receiveQuestion(entry, questionId, text, by, peers, context);
        },
        async saveContext(text) {
          // The local join chose both the private session and the pinned
          // room. Let an accepted final write finish even after disconnect.
          try {
            await engine.save(text, {
              routeId: invitation.routeId,
              hostPublicKey: invitation.key,
            });
            entry.view.recap = "saved";
          } catch (error) {
            entry.view.recap = "failed";
            throw error;
          }
        },
        cancel(questionId) {
          cancel(entry, questionId);
        },
        reconnecting(value) {
          entry.view.reconnecting = value;
        },
        disconnect() {
          disconnected(entry, "The room connection closed.");
        },
      },
      entry.abort.signal,
    );
    if (!entry.abort.signal.aborted) entry.channel = channel;
    return { id };
  } catch {
    disconnected(entry);
    entries.delete(id);
    fail("connection_failed");
  }
}

async function saveNote(entry: Entry, id: string, text: string) {
  if (!entry.engine || !bounded(text, 12000)) fail("invalid_note");
  // The engine serializes writes per private source and checks the deterministic
  // metadata key on retry, including when a previous response was lost.
  await entry.engine.save(text, entry.view.id + ":" + id);
}

export async function consultationRequest(
  method: string,
  parts: string[],
  body: unknown,
  defaultRelay: string,
) {
  if (parts[1] === "consultation-sources") {
    if (method === "GET" && parts.length === 4 && parts[3] === "model")
      return {
        provider: await consultationModelForSource(
          decodeURIComponent(parts[2]),
        ),
      };
    if (method === "GET" && parts.length === 4 && parts[3] === "excerpts") {
      return {
        excerpts: await listConsultationExcerpts(decodeURIComponent(parts[2])),
      };
    }
    fail("unknown_operation");
  }
  if (parts.length === 2) {
    if (method === "GET")
      return { consultations: [...entries.values()].map((item) => item.view) };
    if (method === "POST" && isObject(body))
      return attachConsultation(body, defaultRelay);
  }
  const entry = entries.get(parts[2]);
  if (!entry) fail("consultation_missing");
  if (method === "POST" && parts.length === 4 && parts[3] === "disconnect") {
    disconnected(entry);
    return { ok: true };
  }
  if (method === "DELETE" && parts.length === 3) {
    disconnected(entry);
    entries.delete(entry.view.id);
    return { ok: true };
  }
  if (method !== "POST" || parts.length !== 4 || !isObject(body))
    fail("unknown_operation");
  if (
    parts[3] === "save-note" &&
    validId(body.operationId) &&
    bounded(body.text, 12000)
  ) {
    await saveNote(entry, "note-" + body.operationId, body.text);
    return { ok: true };
  }
  const q = entry.view.questions.find((v) => v.id === body.questionId);
  if (!q) fail("question_unavailable");
  if (
    parts[3] === "save" &&
    (body.part === "question" || body.part === "answer")
  ) {
    const value = body.part === "question" ? q.text : q.answer;
    if (!value) fail("message_unavailable");
    await saveNote(entry, q.id + "-" + body.part, value);
    if (body.part === "question") q.savedQuestion = true;
    else q.savedAnswer = true;
  } else if (parts[3] === "reply" && bounded(body.text, MAX_AGENT_ANSWER)) {
    entry.inference.get(q.id)?.abort();
    await release(entry, q, body.text);
  } else if (parts[3] === "decline") {
    entry.inference.get(q.id)?.abort();
    await release(entry, q);
  } else fail("unknown_operation");
  return { ok: true };
}
export function closeConsultations() {
  for (const entry of entries.values()) disconnected(entry);
  entries.clear();
}
