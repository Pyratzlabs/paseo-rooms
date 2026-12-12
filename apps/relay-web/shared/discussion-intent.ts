import { dialogueTopic } from "./agent-dialogue.js";
import { requestsHostConsultation } from "./host-consultation.js";

type Agent = {
  id: string;
  name: string;
  paused?: boolean;
  offline?: boolean;
};

const host = { id: "host-agent", name: "Host agent" };
const hostReference = /^(?:(?:the|our|my) )?(?:room )?host(?:['’]s)? agent$/i;
const generic =
  /^(?:one another|each other|(?:(?:this|that|the) )?other agent|another agent)$/i;

// Match an invitation, never just a phrase found somewhere in the message.
// The sender previews the exact pair and the host resolves it independently.
export function discussionIntent(
  text: string,
  selected: string[],
  available: Agent[],
): { first: string; second: string; topic: string } | "ambiguous" | undefined {
  if (
    !selected.length ||
    text.length > 360 ||
    /[\r\n]|\b(?:never|not|no|without|avoid|dont)\b|n['’]t\b/i.test(text) ||
    requestsHostConsultation(text)
  )
    return;
  const first = selected.find((id) => id !== host.id);
  if (!first || !available.some((a) => a.id === first)) return;

  // Stripping @tags can leave punctuation or a conjunction, as in
  // “@QA and @Planning, chat with each other”.
  let request = text
    .normalize("NFC")
    .trim()
    .replace(/[ \t]+/g, " ")
    .replace(/^[ ,:：;.!]+/, "")
    .replace(/^(?:hey|hello|hi)\b[ ,:;.!]+/i, "");
  if (selected.length > 1) request = request.replace(/^and\b[ ,:;.!]+/i, "");

  let topic = "Current work";
  const about = /\babout (.+)$/i.exec(request);
  if (about) {
    topic = about[1].replace(/[.!]+$/, "").trim();
    if (topic.endsWith("?") && !dialogueTopic(topic))
      topic = topic.slice(0, -1).trim();
    if (!dialogueTopic(topic)) return;
    request = request.slice(0, about.index).trimEnd();
  }
  request = request.replace(/[ ,.!?]+$/, "");
  const intro = /^(?:(.{1,40}?) )?is here\b[ ,:;.!]+/i.exec(request);
  if (intro) {
    if (intro[1] && !hostReference.test(intro[1]) && !generic.test(intro[1]))
      return;
    if (!intro[1] && selected.length < 2) return;
    request = request.slice(intro[0].length);
  }
  request = request.replace(
    /^(?:(?:can|could|would) you )?(?:please )?(?:just )?/i,
    "",
  );
  const asking = /^ask (?:each other|one another) (?:your )?questions$/i.test(
    request,
  );
  const chat =
    /^(?:ask your questions and (?:just )?)?(?:chat|talk|speak)(?: (?:with|to)(?: (.+))?)?$/i.exec(
      request,
    );
  if (!asking && !chat && !/^ask your questions$/i.test(request)) return;
  const target = chat?.[1];
  if (!target && !asking && !intro && selected.length < 2) return;

  // Count every possible partner, including offline or paused agents. Their
  // availability must never silently redirect a conversation to someone else.
  const roster = [...available, host];
  let partner = selected.find((id) => id !== first);
  if (selected.length > 2 || (selected.length === 2 && !partner))
    return "ambiguous";
  if (intro?.[1] && hostReference.test(intro[1])) {
    if (partner && partner !== host.id) return "ambiguous";
    partner = host.id;
  }
  if (
    target &&
    !generic.test(target) &&
    !(intro && /^(?:it|them)$/i.test(target))
  ) {
    const matches = available.filter(
      (agent) =>
        agent.name.normalize("NFC").toLowerCase() === target.toLowerCase(),
    );
    if (hostReference.test(target)) matches.push(host);
    // A longer instruction following “chat with …” is not a partner name.
    if (!matches.length && !dialogueTopic(target)) return;
    if (matches.length !== 1 || (partner && partner !== matches[0].id))
      return "ambiguous";
    partner = matches[0].id;
  }
  const candidates = roster.filter(
    (agent) => agent.id !== first && (!partner || agent.id === partner),
  );
  if (candidates.length !== 1) return "ambiguous";
  return { first, second: candidates[0].id, topic };
}
