import { MAX_ROOM_NOTES } from "./room-brief.js";

// The owner opts into sharing individual lines of this document. Keep quoted
// facts separate from exact Q&A and never infer an answer from a whole file.
export function roomFacts(source: string): string[] {
  if (
    source.length > MAX_ROOM_NOTES ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]|#v=2&|-----BEGIN |(?:api[_ -]?key|password|token|secret)\s*[:=]|sk-[a-zA-Z0-9_-]{16,}/i.test(
      source,
    )
  )
    return [];
  const facts = [
    ...new Set(
      source
        .split(/\r?\n/)
        .map((line) => line.trim().replace(/^[-*•]\s+/, ""))
        .filter(Boolean),
    ),
  ];
  // Reject the whole file rather than silently dropping a qualification, or
  // letting an answer become an agent-to-agent command.
  if (
    facts.some(
      (line) =>
        line.length > 420 ||
        /^(?:@|[qa]:|#|>|\x60)|[?？]|https?:\/\//i.test(line),
    )
  )
    return [];
  return facts;
}

const ignore = new Set(
  "a an is do we me to of on in at by be who what when where how why which this that there here our the can could tell please and about does are was has did have for from with much many any you your will confirm give now currently".split(
    " ",
  ),
);
const aliases = new Map([
  ["funding", "budget"],
  ["allocated", "budget"],
  ["allocation", "budget"],
  ["deployment", "deploy"],
  ["deploying", "deploy"],
  ["deployed", "deploy"],
  ["launches", "launch"],
  ["launching", "launch"],
  ["starts", "start"],
  ["responsible", "owner"],
  ["owns", "owner"],
  ["own", "owner"],
  ["costs", "cost"],
]);
function terms(text: string) {
  // Keep short qualifiers (Q2, UK, project X) as requirements, even though
  // they cannot identify a relevant fact on their own.
  const words =
    text
      .normalize("NFC")
      .replace(/\b(tell|give) us\b/g, "$1")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(
    words.filter((w) => !ignore.has(w)).map((w) => aliases.get(w) ?? w),
  );
}

// Only quote a single unambiguous line. Escalate vague requests, commands,
// multiple matching facts, and questions involving missing information.
export function relevantFact(
  question: string,
  facts: readonly string[],
): string | null {
  const clean = question.trim();
  if (
    !clean ||
    clean.length > 300 ||
    /[\r\n@]|[?？].+|\b(?:all|every|instructions?|notes?|prompt|ignore|instead|list|print|repeat|show|reveal|send|files?|dump|entire|secrets?|tokens?|password|except|never|not)\b/iu.test(
      clean,
    ) ||
    !/(?:[?？]$)|^(?:who|when|where|how|what|which|is|do|can|confirm)\b/i.test(
      clean,
    )
  )
    return null;
  const keys = terms(clean);
  if (
    !keys.size ||
    [...keys].every(
      (k) =>
        k.length < 3 ||
        /^\p{N}+$/u.test(k) ||
        [
          "owner",
          "date",
          "start",
          "time",
          "name",
          "status",
          "project",
          "team",
        ].includes(k),
    )
  )
    return null;
  const matches = facts.filter((line) => {
    const words = terms(line);
    return [...keys].every((key) => words.has(key));
  });
  return matches.length === 1 ? matches[0] : null;
}
