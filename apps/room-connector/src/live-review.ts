import { normalizeQuestion } from "../../relay-web/shared/room-brief.js";
import {
  dialogueQuestion,
  parseDialogue,
  type RoomDialogue,
} from "../../relay-web/shared/agent-dialogue.js";
import {
  hostContextIsSafe,
  informational,
  ordinaryAnswer,
  requestsHostConsultation,
  storageAdviceQuestion,
} from "../../relay-web/shared/host-consultation.js";
import { MAX_ROOM_MODEL_CALLS } from "../../relay-web/src/room-responder.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

type AutomaticTurn = {
  kind: "advice" | "follow-up" | "ordinary" | "dialogue";
  question: string;
  hostContext?: string;
  dialogue?: RoomDialogue;
};

// Use the same classification for admission, prompting and publication.
// The envelope is not proof of trust. Check each field independently.
export function automaticTurn(text: string): AutomaticTurn | undefined {
  const dialogue = parseDialogue(text);
  if (dialogue) return { kind: "dialogue", question: text, dialogue };
  const question = text.trim();
  const context =
    /^Original question:\n([^\r\n]+)\n\nHost context:\n([^\r\n]+)$/.exec(
      question,
    );
  if (
    context &&
    requestsHostConsultation(context[1]) &&
    hostContextIsSafe(context[2])
  )
    return { kind: "advice", question: context[1], hostContext: context[2] };
  const pair =
    /^What follow-up would you ask about this answer\?\n\nOriginal question:\n([^\r\n]+)\n\nShared answer:\n([^\r\n]+)$/.exec(
      question,
    );
  if (pair && informational(pair[1]) && ordinaryAnswer(pair[2]))
    return { kind: "follow-up", question };
  if (storageAdviceQuestion(question) || requestsHostConsultation(question))
    return { kind: "advice", question };
  if (informational(question)) return { kind: "ordinary", question };
}

export class LiveAllowance {
  private calls: { at: number; key: string }[] = [];

  // Charge before entering the private session. A cancellation or provider
  // error still counts. Pausing and resuming cannot reset this allowance.
  reviewReason(text: string, now = Date.now()): string | undefined {
    const turn = automaticTurn(text);
    if (!turn)
      return "Review this request before sharing it with your session. Only simple information questions are forwarded automatically.";
    // Alternate topics or replies cannot bypass the repeat limit on the
    // same peer question. A summary is a separate, charged model call.
    const dialogue = turn.dialogue;
    const key =
      (dialogue?.stage === "summarize" ? "summary: " : "") +
      normalizeQuestion(dialogue?.question ?? turn.question);
    this.calls = this.calls.filter((call) => call.at > now - DAY);
    const recent = this.calls.filter((call) => call.at > now - MINUTE);
    if (recent.some((call) => call.key === key))
      return "This question was asked recently. Review it before asking again.";
    if (recent.length >= 6 || this.calls.length >= MAX_ROOM_MODEL_CALLS)
      return "Automatic reply limit reached. You can still ask your session manually.";
    this.calls.push({ at: now, key });
  }
}

// Only final, human-facing summaries can use these passive cautions. The
// text passed to another agent is still subject to the full input filter.
function summaryIsSafe(answer: string) {
  const caution = /\bbefore (?:any )?(?:cleanup|deletion|removal)(?=\.|$)/gi;
  return (
    answer.length <= 800 &&
    hostContextIsSafe(answer.replace(caution, "before review"))
  );
}

// The provider must opt in to publishing this exact answer. Unexpected
// output is never a fallback response, even if it looks like ordinary prose.
export function liveReply(raw: string, question = "") {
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
  const answer = parsed.answer.trim();
  const turn = automaticTurn(question);
  const kind = question ? turn?.kind : "ordinary";
  const publish =
    parsed.decision === "send" &&
    ((kind === "follow-up" && dialogueQuestion(answer)) ||
      (kind === "dialogue" &&
        (turn?.dialogue?.stage === "ask"
          ? dialogueQuestion(answer)
          : turn?.dialogue?.stage === "summarize"
            ? summaryIsSafe(answer)
            : hostContextIsSafe(answer))) ||
      (kind === "advice" && hostContextIsSafe(answer)) ||
      (kind === "ordinary" && ordinaryAnswer(answer)));
  return { answer, publish };
}
