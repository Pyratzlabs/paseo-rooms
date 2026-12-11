import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const id = z.string().min(1).max(256);
const room = z.string();
const item = z.discriminatedUnion("kind", [
  z.object({
    id,
    room,
    kind: z.literal("admission"),
    owner: z.string(),
    agent: z.string(),
    code: z.string(),
  }),
  z.object({
    id,
    room,
    kind: z.literal("question"),
    from: z.string(),
    text: z.string(),
  }),
  z.object({
    id,
    room,
    kind: z.enum(["mention", "result"]),
    from: z.string(),
    text: z.string(),
  }),
]);
export type AttentionItem = z.infer<typeof item>;
export const attentionFeed = defineSubscription({
  name: "room-attention",
  input: z.object({ agentId: id }),
  event: z.object({ agentId: id, items: z.array(item) }),
});
export const attentionAction = defineRpc({
  name: "room-attention-action",
  input: z.object({
    agentId: id,
    id,
    response: z.discriminatedUnion("action", [
      z.object({ action: z.enum(["approve", "decline", "dismiss"]) }),
      z.object({
        action: z.literal("answer"),
        text: z.string().trim().min(1).max(3072),
      }),
    ]),
  }),
  output: z.object({ ok: z.literal(true) }),
});
