import { MAX_ROOM_MODEL_CALLS } from "../../relay-web/src/room-responder.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export class LiveAllowance {
  private calls: number[] = [];

  // Charge automatic attempts before entering the private session. A retry
  // requested by the owner is explicit and does not spend the automatic budget.
  reviewReason(now = Date.now()): string | undefined {
    this.calls = this.calls.filter((at) => at > now - DAY);
    if (
      this.calls.length >= MAX_ROOM_MODEL_CALLS ||
      this.calls.filter((at) => at > now - MINUTE).length >= 6
    )
      return "Automatic reply limit reached. You can still ask your session manually.";
    this.calls.push(now);
  }
}

// The provider must opt in to publishing this exact answer. Unexpected
// output is never a fallback response, even if it looks like ordinary prose.
export function liveReply(raw: string) {
  if (raw.length > 8192) throw new Error("Unexpected reply size.");
  const parsed: unknown = JSON.parse(raw);
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Object.keys(parsed).length !== 2 ||
    !("decision" in parsed) ||
    (parsed.decision !== "send" && parsed.decision !== "review") ||
    !("answer" in parsed) ||
    typeof parsed.answer !== "string" ||
    // JSON.parse alone silently accepts conflicting duplicate keys.
    raw.match(/"(?:\\.|[^"\\])*"\s*:/g)?.length !== 2
  )
    throw new Error("Unexpected reply format.");
  return { answer: parsed.answer.trim(), publish: parsed.decision === "send" };
}
