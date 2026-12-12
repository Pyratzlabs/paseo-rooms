import { MAX_AGENT_QUESTION, type RoomAgent } from "./room-agents.js";

// Ignore quoted questions and examples when deciding whom to wake up. This
// never modifies the message delivered to the room or to the chosen agent.
export function unquoted(text: string) {
  return text.replace(
    /^[ \t]*>.*$|```[\s\S]*?(?:```|$)|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’|(?:^|\s)'[^'\n]*'(?=\W|$)/gmu,
    (quoted) => " ".repeat(quoted.length),
  );
}

export function isAcknowledgement(message: string, expanded = true): boolean {
  if (!message || message.length > 128) return false;
  let words = message
    .replace(/[\s!.,👍🙏✅\uFE0F\p{Emoji_Modifier}]+/gu, " ")
    .trim();
  if (expanded) {
    words = words
      .replace(/[👏🙌👌💜❤🎉💯]+/gu, " ")
      .replace(/\s+/gu, " ")
      .trim()
      .replace(
        /\b(?:awesome|cool|nice|excellent|cheers|amazing|well done)\b/giu,
        "thanks",
      )
      .replace(
        /\b(?:thanks|thank you) (?:so much|very much|for (?:the update|your help|clarifying|sharing)|team|both)\b/giu,
        "thanks",
      )
      .replace(
        /\b(?:that (?:was helpful|helps|makes sense)|much appreciated|makes sense|sounds good to me)\b/giu,
        "noted",
      );
  }
  return (
    !words ||
    /^(?:(?:thanks(?: a lot| everyone)?|thank you(?: all)?|ok(?:ay)?|looks good|great|noted|agreed|understood|sounds good|got it|perfect|merci|gracias)(?: |$))+$/iu.test(
      words,
    )
  );
}

// Keep this decision identical in the sender preview and on the host. A
// substantive answer that starts with FYI is still an answer in a discussion.
export function isQuietMessage(message: string, topicRouting = true): boolean {
  const text = message.normalize("NFC").trim();
  if (
    /^(?:fyi\b|for (?:your )?information\b|no (?:reply|response) needed\b)/i.test(
      text,
    )
  )
    return !/[?？]/u.test(topicRouting ? unquoted(text) : text);
  return isAcknowledgement(text, topicRouting);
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

// Narrow, directional cues. A question about funding can go to Finance.
// Naming a project "Funding" does not make it an expert on every finance topic.
const specialties = [
  [
    "finance financial accounting",
    "budget funding spend spending revenue cost expense payroll",
  ],
  ["billing accounting", "invoice payment refund subscription"],
  ["launch release devops", "deploy deployment rollout"],
  ["design designer", "layout typography wireframe mockup"],
  ["legal counsel", "contract agreement licence license"],
  ["security", "vulnerability encryption authentication"],
].map(([labels, cues]) => ({
  labels: [...terms(labels)],
  cues: [...terms(cues)],
}));

/** Match only public agent labels. Never search a participant's notes to route a question. */
export function suggestedAgents(
  message: string,
  agents: RoomAgent[],
  ownedIds: string[],
  topicRouting = true,
): RoomAgent[] {
  if (
    message.length > MAX_AGENT_QUESTION ||
    isQuietMessage(message, topicRouting)
  )
    return [];
  const prompt = topicRouting
    ? unquoted(message).replace(/https?:\/\/\S+|(?:^|\s)\S+@\S+/giu, " ")
    : message;
  if (
    !/[?？]|^(?:who|when|where|why|which|how|what|can|could|please|check|confirm|summari[sz]e|review|explain|find|tell|compare|give|help|do|is|are|does|will|would|should)\b/iu.test(
      prompt.trim(),
    )
  )
    return [];

  const words = terms(prompt);
  const available = agents
    .filter((agent) => !agent.paused && !agent.offline)
    .map((agent) => ({ agent, label: terms(agent.name) }));
  // A literal name takes priority. Infer at most one extra agent, and only
  // if the topic is unambiguous. Keep owned agents and the normal host fallback.
  const matches = available.filter((entry) =>
    [...entry.label].some(
      (word) =>
        words.has(word) &&
        (!topicRouting ||
          !available.some((other) => other !== entry && other.label.has(word))),
    ),
  );
  if (topicRouting && !matches.length) {
    // Teams also talk about compute and performance budgets.
    const cuesInQuestion = terms(
      prompt.replace(
        /\b(?:latency|token|time|error|memory|cpu|performance|size|byte|bandwidth|compute|resource)[ -]+(?:budget|cost)s?\b/giu,
        " ",
      ),
    );
    const topics = specialties.filter(({ cues }) =>
      cues.some((t) => cuesInQuestion.has(t)),
    );
    const experts = available.filter(({ label }) =>
      topics.some(({ labels }) => labels.some((t) => label.has(t))),
    );
    if (experts.length === 1) matches.push(experts[0]);
  }
  return available
    .filter(
      (entry) => matches.includes(entry) || ownedIds.includes(entry.agent.id),
    )
    .slice(0, 4)
    .map(({ agent }) => agent);
}

// In live chat, Auto includes the sender's connected agents. Explicit tags
// select other responders. Neither case depends on the words in the message.
export function conversationAgents(agents: RoomAgent[], ownedIds: string[]) {
  return agents.filter(
    (agent) => ownedIds.includes(agent.id) && !agent.paused && !agent.offline,
  );
}
