import { MAX_AGENT_ANSWER as MAX_ANSWER } from "./room-agents.js";
export const MAX_ROOM_NOTES = 6000;

export function normalizeQuestion(text: string): string {
  return text.toLowerCase().trim().replace(/\s+/gu, " ").replace(/\?$/u, "");
}

/** The owner can approve literal answers for unattended delivery without model access. */
export function answerPairs(notes: string) {
  return [...notes.matchAll(/^Q:[ \t]*(.+)\r?\nA:[ \t]*(.+)$/gim)]
    .map((match) => ({
      question: normalizeQuestion(match[1]),
      answer: match[2].trim(),
    }))
    .filter(
      (pair) =>
        pair.question && pair.answer && pair.answer.length <= MAX_ANSWER,
    );
}

// Strip only the local agent's own leading address for deterministic lookup.
// Retain the original room message for model replies, records and owner review.
export function briefQuestion(text: string, agentName?: string) {
  if (!agentName) return text;
  const message = text.trimStart().normalize("NFC");
  const prefix = "@" + agentName.normalize("NFC").trim();
  if (
    message.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase() ||
    !/^[\s,:：]/u.test(message.slice(prefix.length))
  )
    return text;
  return message.slice(prefix.length).replace(/^[,:：]?\s*/u, "");
}

export function pinnedAnswer(
  pairs: ReturnType<typeof answerPairs>,
  question: string,
  agentName?: string,
) {
  const exact = normalizeQuestion(question);
  const local = normalizeQuestion(briefQuestion(question, agentName));
  return (
    pairs.find((p) => p.question === exact) ??
    pairs.find((p) => p.question === local)
  )?.answer;
}
