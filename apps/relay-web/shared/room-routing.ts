import type { RoomAgent } from "./room-agents.js";

// Keep this decision identical in the sender preview and on the host.
export function isQuietMessage(message: string): boolean {
  const text = message.normalize("NFC").trim();
  if (/[?？]/u.test(text)) return false;
  if (
    /^(?:fyi\b|for (?:your )?information\b|no (?:reply|response) needed\b)/i.test(
      text,
    )
  )
    return true;
  if (!text || text.length > 128) return false;
  const words = text
    .replace(/[\s!.,👍🙏✅\uFE0F\p{Emoji_Modifier}]+/gu, " ")
    .trim();
  return (
    !words ||
    /^(?:(?:thanks(?: a lot| everyone)?|thank you(?: all)?|ok(?:ay)?|looks good|great|noted|agreed|understood|sounds good|got it|perfect|merci|gracias)(?: |$))+$/iu.test(
      words,
    )
  );
}

const stopWords = new Set(
  "the and are can what does have when with who for this that how our my about should agent chat room session team assistant".split(
    " ",
  ),
);
function terms(text: string) {
  return new Set(
    (
      text
        .normalize("NFC")
        .toLowerCase()
        .match(/[\p{L}\p{N}]{3,}/gu) ?? []
    )
      .filter((t) => !stopWords.has(t))
      .map((t) => (t.length > 4 ? t.replace(/s$/, "") : t)),
  );
}

/** Match only public agent labels. Never search a participant's notes to route a question. */
export function suggestedAgents(
  message: string,
  agents: RoomAgent[],
  ownedIds: string[],
): RoomAgent[] {
  if (
    message.length > 1024 ||
    isQuietMessage(message) ||
    !/[?？]|^(?:who|when|where|why|which|how|what|can|could|please|check|confirm|summari[sz]e|review|explain|find|tell|compare|give|help|do|is|are|does|will|would|should)\b/iu.test(
      message.trim(),
    )
  )
    return [];
  const words = terms(message);
  return agents
    .filter(
      (a) =>
        !a.paused &&
        !a.offline &&
        (ownedIds.includes(a.id) ||
          [...terms(a.name)].some((t) => words.has(t))),
    )
    .slice(0, 4);
}
