import { isAcknowledgement } from "./room-routing.js";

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
  /\b(?:purg\w*|prun\w*|trash|unlink|discard|uninstall|truncate|shutdown|kill|rm|rmdir|chmod|chown|format the|clean the|free up the|clear the)\b/i,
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

export function informational(question: string) {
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

export function ordinaryAnswer(answer: string) {
  return (
    answer.length <= 800 &&
    plain(answer) &&
    !isAcknowledgement(answer) &&
    !/\?|\b(?:uncertain|unknown|unsure|not sure|not clear|unclear|maybe|perhaps|might|cannot|can['’]t|don['’]t know|need approval|needs review|i will|we will|i['’]ll|we['’]ll)\b/i.test(
      answer,
    )
  );
}

// Distinguish asking which *local* test data might be eligible for review
// from asking someone to delete it or provide executable instructions.
export function storageAdviceQuestion(question: string, context = question) {
  if (
    question.length > 360 ||
    !/\b(?:local|tests?|testing|disk|storage|sessions?|environments?|caches?)\b/i.test(
      context,
    )
  )
    return false;
  const advice = question
    .replace(
      / +(?:please )?only explain,? without changing or deleting anything\.?$/i,
      "",
    )
    .replace(
      /\b(?:eligible for|candidates? for) (?:cleanup|deletion|removal)\b/gi,
      "eligible for review",
    )
    .replace(
      /\b(?:can (?:safely be|be safely) (?:deleted|removed)|(?:is|are) safe to (?:delete|remove))(?=$|[?.,]| (?:from|and how|after|when|without|to (?:avoid|reduce|free|reclaim))\b)/gi,
      "is eligible for review",
    );
  if (advice === question) return false;
  const parts = advice.split(/\? +/);
  return (
    parts.length <= 2 &&
    parts.every((part) =>
      informational(part.replace(/^based on your earlier analysis,? +/i, "")),
    )
  );
}

export function requestsHostConsultation(question: string): boolean {
  if (question.length > 360 || /[\r\n]/.test(question)) return false;
  // A short description may identify the host before a request like
  // “Chat with it to find out …”. Never infer a host from “it” alone.
  const parts = question.trim().split(/[.]\s+/);
  if (parts.length > 2) return false;
  const request = parts.pop()!;
  const background = parts[0];
  if (
    background &&
    (!plain(background) || !/\bhost(?:['’]s)? agent\b/i.test(background))
  )
    return false;
  const match =
    /^(?:(?:can|could|would) you )?(?:please )?(?:ask|consult(?: with)?|check with|(?:chat|talk|speak) (?:with|to)) ((?:(?:the|our|my) )?(?:room )?host(?:['’]s)?(?: agent)?|it|them)\b[,:]? +(?:to (?:find out|check|explain|clarify) )?(.+)$/i.exec(
      request,
    );
  if (!match || (!background && /^(?:it|them)$/i.test(match[1]))) return false;
  const topic = match[2]
    .replace(/^about (?=what|which|why|how|when)/i, "")
    .replace(/^(?:whether|if) /i, "is ");
  if (/^about /i.test(topic)) {
    return /^about (?:the |our |my )?(?:local |current |project |test |testing )*(?:disk (?:usage|space)|storage(?: usage)?|test results|progress|status|timeline|milestones?|services?|environments?|sessions?|blockers?)[?.]?$/i.test(
      topic,
    );
  }
  return informational(topic) || storageAdviceQuestion(topic, question);
}

export function hostContextIsSafe(text: string): boolean {
  if (text.length > 800 || /[\r\n]/.test(text)) return false;
  // Allow passive descriptions of review candidates, never a directive
  // to delete, a claim of completed action or a command to execute.
  const facts = text.replace(
    /\b(?:(?:eligible|candidates?) for (?:deletion|removal|cleanup)|(?:deletion|removal|cleanup) candidates?|review before (?:deletion|removal|cleanup))\b/gi,
    "review candidates",
  );
  return ordinaryAnswer(facts);
}
