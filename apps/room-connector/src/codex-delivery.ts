import { unref } from "../../relay-web/src/room-timers.js";
import { CodexWriterBusy } from "./codex-rpc.js";
import { CodexRecapFile } from "./codex-recap-file.js";
import { returnedContext } from "./returned-context.js";

export class UnconfirmedInjection extends Error {}

// One owner-selected session per connector. Retries reuse its original
// binding and repeat the account, workspace and idle checks. The file is for
// the owner to recover manually. Never read arbitrary files back into Codex.
export function codexDelivery(
  inject: (text: string, current: () => boolean) => Promise<void>,
  file: Pick<CodexRecapFile, "write" | "clear"> = new CodexRecapFile(),
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let delivered: string | undefined;
  let uncertain: string | undefined;
  let stopped = false;
  let finalRetry = false;
  let serial = Promise.resolve();

  function enqueue(task: () => Promise<void>) {
    const next = serial.then(task);
    serial = next.catch(() => {});
    return next;
  }

  return {
    stopContextRetry() {
      stopped = true;
      // A verified host closure has its own final delivery. A disconnect,
      // agent removal or deliberate leave only stops the normal retry.
      if (!finalRetry) clearTimeout(timer);
    },
    saveContext(text: string, final = false, onDelivered?: () => void) {
      const content = returnedContext(text);
      const current = ++generation;
      finalRetry = final;
      clearTimeout(timer);
      const until = Date.now() + 5 * 60_000;
      let recovery: string | undefined;
      let delay = 3000;

      const valid = () => generation === current && (final || !stopped);
      async function attempt() {
        if (!valid()) throw new Error("Save cancelled.");
        if (delivered === content) return;
        try {
          if (final && uncertain === content) throw new UnconfirmedInjection();
          await inject(content, valid);
        } catch (error) {
          if (error instanceof UnconfirmedInjection) uncertain = content;
          if (!(error instanceof CodexWriterBusy)) {
            // A final save cannot be repeated from the room. Keep a copy
            // even if Codex goes away or did not acknowledge a write.
            if (final && !recovery) {
              const path = await file.write(content);
              console.error(
                "Could not confirm Codex delivery. Local recap:",
                path,
              );
            }
            throw error;
          }
          if (!recovery) {
            recovery = await file.write(content);
            console.error(
              "Codex still has the chat open. Close it to sync. Retrying for up to five minutes. Local recap:",
              recovery,
            );
          }
          if (!valid()) throw new Error("Save cancelled.");
          const remaining = until - Date.now();
          if (remaining > 0) {
            timer = setTimeout(
              () => {
                void enqueue(attempt).catch(() => {
                  console.error(
                    "Automatic delivery stopped. Local recap:",
                    recovery,
                  );
                });
              },
              Math.min(delay, remaining),
            );
            if (!final) unref(timer);
            delay = Math.min(delay * 2, 30000);
          } else {
            console.error(
              "Codex is still open. Paste the local recap into the chat:",
              recovery,
            );
          }
          return;
        }
        uncertain = undefined;
        delivered = content;
        await file.clear();
        if (recovery) {
          console.error("Paseo Rooms saved the recap in Codex.");
          onDelivered?.();
        }
      }

      return enqueue(async () => {
        await attempt();
        if (recovery) throw new Error("context_writer_busy");
      });
    },
  };
}
