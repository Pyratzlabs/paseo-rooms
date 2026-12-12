import { z } from "zod";

export const roomMessage = { kind: "room-message", version: 1 } as const;
export const roomMessageData = z
  .object({ author: z.string(), text: z.string() })
  .strict();
