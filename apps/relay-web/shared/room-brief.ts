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
