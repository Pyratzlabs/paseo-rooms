import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/);
const name = z.string().trim().min(1).max(40);
const reply = z.string().trim().min(1).max(3072);
const text = z.string().trim().min(1).max(1024);
const done = z.object({ ok: z.literal(true) });
const question = z.object({
  id,
  text: z.string(),
  askedBy: z.string(),
  answer: z.string().optional(),
  state: z.enum([
    "pending",
    "sending",
    "unconfirmed",
    "answered",
    "declined",
    "closed",
  ]),
  savedQuestion: z.boolean().optional(),
  savedAnswer: z.boolean().optional(),
});
const consultation = z.object({
  id,
  name,
  ownerName: name,
  sourceAgentId: id,
  autoReply: z.boolean().default(true),
  roomLabel: z.string(),
  pairingCode: z.string().optional(),
  status: z.enum(["connecting", "pending", "approved", "disconnected"]),
  reconnecting: z.boolean().optional(),
  recap: z.enum(["saved", "failed"]).optional(),
  error: z.string().optional(),
  questions: z.array(question),
});
export type Consultation = z.infer<typeof consultation>;
export const consultationsRpc = defineRpc({
  name: "room-consultations",
  input: z.object({}),
  output: z.object({
    consultations: z.array(consultation),
    defaultRelay: z.string(),
  }),
});
export const consultationModelRpc = defineRpc({
  name: "room-source-model",
  input: z.object({ sourceAgentId: id }),
  output: z.object({ provider: z.enum(["Anthropic", "OpenAI"]).nullable() }),
});
export const consultationExcerptsRpc = defineRpc({
  name: "room-source-excerpts",
  input: z.object({ sourceAgentId: id }),
  output: z.object({
    excerpts: z.array(
      z.object({ role: z.enum(["user", "assistant"]), text: z.string() }),
    ),
  }),
});
export const connectAgentRpc = defineRpc({
  name: "connect-room-agent",
  input: z.object({
    inviteUrl: z.string().trim().min(1).max(4096),
    sourceAgentId: id,
    name,
    ownerName: name,
    approvedNotes: z.string().max(6000),
    useModel: z.boolean().default(false),
    autoReply: z.boolean().default(true),
  }),
  output: z.object({ id }),
});
export const manageConsultationRpc = defineRpc({
  name: "manage-room-consultation",
  input: z.discriminatedUnion("action", [
    z.object({ action: z.literal("disconnect"), id }),
    z.object({ action: z.literal("dismiss"), id }),
    z.object({ action: z.literal("reply"), id, questionId: id, text: reply }),
    z.object({ action: z.literal("decline"), id, questionId: id }),
    z.object({
      action: z.literal("save"),
      id,
      questionId: id,
      part: z.enum(["question", "answer"]),
    }),
    z.object({
      action: z.literal("save-note"),
      id,
      text: z.string().min(1).max(12000),
      operationId: id,
    }),
  ]),
  output: done,
});
const hostedAgent = z.object({
  offline: z.boolean().optional(),
  paused: z.boolean().optional(),
  id,
  name,
  ownerName: name,
  status: z.enum(["pending", "approved"]),
  pairingCode: z.string().optional(),
});
export const openHostRoomRpc = defineRpc({
  name: "open-host-room",
  input: z.object({ token: id }),
  output: z.object({
    url: z.string().startsWith("https://paseo-rooms.pyratz.com/r/"),
  }),
});
export const hostedAgentsRpc = defineRpc({
  name: "hosted-room-agents",
  input: z.object({ token: id }),
  output: z.object({
    agents: z.array(hostedAgent),
    paused: z.boolean().default(false),
    threads: z
      .array(
        z.object({
          id,
          author: name,
          message: z.string(),
          answer: z.string().optional(),
          speaker: name.optional(),
          status: z.enum(["pending", "sent", "answered", "closed"]),
        }),
      )
      .default([]),
  }),
});
export const manageHostedAgentRpc = defineRpc({
  name: "manage-hosted-room-agent",
  input: z.discriminatedUnion("action", [
    z.object({ action: z.literal("approve"), token: id, id }),
    z.object({ action: z.literal("pause"), token: id, id: z.literal("all") }),
    z.object({ action: z.literal("resume"), token: id, id: z.literal("all") }),
    z.object({ action: z.literal("stop"), token: id, id }),
    z.object({ action: z.literal("remove"), token: id, id }),
    z.object({ action: z.literal("ask"), token: id, id, text }),
  ]),
  output: done,
});
