import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const approval = z.string().regex(/^[a-f0-9]{64}$/);
export const updateStatusRpc = defineRpc({
  name: "room-update-status",
  input: z.object({}),
  output: z.object({
    installed: z.string(),
    release: z
      .object({
        version: z.string(),
        notes: z.string(),
        digest: approval,
      })
      .optional(),
    active: z.boolean(),
    phase: z.enum(["idle", "waiting", "installing", "failed", "unavailable"]),
  }),
});

export const updateRoomsRpc = defineRpc({
  name: "room-update",
  input: z.object({ action: z.enum(["upgrade", "cancel"]), digest: approval }),
  output: z.object({ ok: z.literal(true) }),
});
