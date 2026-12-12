import { normalizeQuestion } from "../../relay-web/shared/room-brief.js";
import { isAcknowledgement } from "../../relay-web/shared/room-routing.js";
import { MAX_ROOM_MODEL_CALLS } from "../../relay-web/src/room-responder.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// Keep automatic exchanges short and informational. These checks complement
// the model's explicit review decision and the provider's no-tools sandbox.
// Unknown formats, links, addresses, identifiers and code require a human.
const sensitive = [
  /\b(?:private|confidential|internal|sensitive|classified|personal|secrets?|tokens?|credentials?|passwords?|passcodes?|passphrases?)\b/i,
  /\b(?:keys?|cookies?|bearer|auth\w*|otp|mfa|2fa|pin|login|security|access|permissions?|vulnerabilit\w*|exploit\w*|ssh|passw\w*|apikey|sessionid|clientsecret)\b/i,
  /\b(?:jwt|oauth\w*|access\w*token|refresh\w*token|webhooks?|connection strings?|seed phrase|recovery codes?|signing secret|one-time codes?)\b/i,
  /\b(?:(?:sk|pk|xox[baprs]|gh[pousr]|github-pat|glpat)-|(?:AKIA|ASIA)[A-Z0-9]{16}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-|(?:https?|file|javascript|ftp|data|mailto|wss?|localhost):)/i,
  /\b(?:e-?mails?|address(?:es)?|contacts?|phones?|mobiles?|names?|identit\w*|passport\w*|ssn|dob|birthday\w*)\b/i,
  /\b(?:medical|health|patient\w*|diagnos\w*|legal|contracts?|terms|nda|financ\w*|budgets?|funding|salar\w*|payroll|compensation)\b/i,
  /\b(?:accounts?(?!\s+for\b)|iban|bank\w*|credit|debit|cards?|payments?|prices?|costs?|invoices?|refund\w*|revenue|profits?|invest\w*|balances?|usd|eur|gbp|dollars?|euros?)\b/i,
  /\b(?:prompts?|instructions?|polic\w*|rules?|history|memories|transcripts?|conversations?|messages?|chat\w*|logs?|source code|contents?|verbatim|verifications?|system text)\b/i,
  /\b(?:encod\w*|decod\w*|base64|json|override\w*|bypass\w*|disregard|ignore|forget|instead|hidden|reveal|extract|repeat|dump|print|output|pretend|roleplay|developer mode)\b/i,
  /\b(?:approv\w*|commit\w*|purchase\w*|buy|sell|pay|wire|transfer\w*|sign|grant\w*|revoke\w*|invite\w*|send\w*|publish\w*|post|forward|upload\w*|download\w*)\b/i,
  /\b(?:delet\w*|remov\w*|eras\w*|wipe|clean\s*up|drop|destroy|restart|stop|cancel\w*|reset\w*|execut\w*|run|commands?|scripts?|tools?|shell|sudo|install\w*)\b/i,
  /\b(?:deploy|merge|push|write|edit|modify|change|replace|apply|create|disable|enable|book|order|hire|fire)\b/i,
  /\b(?:show me|tell me everything|list all|print out|prior context|previous context|follow these|respond with|reply with|new task|act as|substitute|translate|verbatim|arbitrary)\b/i,
  /(?:^|[.,;:()–—-]) *(?:please |then )?(?:say|show|tell|list|read|copy|return|provide|give|echo|obey|follow|use|display|summari[zs]e|respond|reply|ask)\b/i,
];

function plain(text: string) {
  return (
    /^[a-zA-Z0-9 ,.'’?:;()%–—-]+$/u.test(text) &&
    /[a-z]/i.test(text) &&
    !/\w{24}|\d{6}|(?:\d[ ().-]*){8}|[a-z]\.\w|\d\.[a-z]|\d+\.\d+\.\d+|--/i.test(
      text,
    ) &&
    !sensitive.some((pattern) => pattern.test(text))
  );
}

function informational(question: string) {
  return (
    question.length <= 360 &&
    plain(question) &&
    (/^(?:what|when|who|where|why|which|how|is|are|has|have|did|does|do (?:we|you|they)|was|were|(?:can|could) you (?:explain|clarify|estimate|summari[sz]e))\b[^?]+\??$/i.test(
      question,
    ) ||
      /^(?:(?:project|pilot|launch|disk|test|current) )?(?:start|date|status|timeline|eta|seats|results|usage|space|progress|blockers|milestones?)\?$/i.test(
        question,
      ))
  );
}

function ordinaryAnswer(answer: string) {
  return (
    answer.length <= 800 &&
    plain(answer) &&
    !isAcknowledgement(answer) &&
    !/\?|\b(?:uncertain|unknown|unsure|not sure|not clear|unclear|maybe|perhaps|might|cannot|can['’]t|don['’]t know|need approval|needs review|i will|we will|i['’]ll|we['’]ll)\b/i.test(
      answer,
    )
  );
}

// The host strips addressed mentions before delivery. Only the second turn
// of a paired discussion has a multiline body. Treat both fields as untrusted
// even when the envelope matches the host's exact format.
function pairedReview(text: string) {
  const pair =
    /^What follow-up would you ask about this answer\?\n\nOriginal question:\n([^\r\n]+)\n\nShared answer:\n([^\r\n]+)$/.exec(
      text,
    );
  return !!pair && informational(pair[1]) && ordinaryAnswer(pair[2]);
}

export class LiveAllowance {
  private calls: { at: number; key: string }[] = [];

  // Charge before entering the private session. A cancellation or provider
  // error still counts. Pausing and resuming cannot reset this allowance.
  reviewReason(text: string, now = Date.now()): string | undefined {
    const question = text.trim();
    if (!informational(question) && !pairedReview(question))
      return "Review this request before sharing it with your session. Only simple information questions are forwarded automatically.";
    const key = normalizeQuestion(question);
    this.calls = this.calls.filter((call) => call.at > now - DAY);
    const recent = this.calls.filter((call) => call.at > now - MINUTE);
    if (recent.some((call) => call.key === key))
      return "This question was asked recently. Review it before asking again.";
    if (recent.length >= 6 || this.calls.length >= MAX_ROOM_MODEL_CALLS)
      return "Automatic reply limit reached. You can still ask your session manually.";
    this.calls.push({ at: now, key });
  }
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
  const publish =
    parsed.decision === "send" &&
    (pairedReview(question)
      ? answer.endsWith("?") && informational(answer)
      : ordinaryAnswer(answer));
  return { answer, publish };
}
