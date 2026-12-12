import {
  MAX_AGENT_ANSWER,
  MAX_AGENT_QUESTION,
  type RoomAgentCollaboration,
} from "../../shared/room-agents.js";
import {
  conversationAgents,
  isQuietMessage,
  suggestedAgents,
  unquoted,
} from "../../shared/room-routing.js";
import type { RoomParticipant } from "./api.js";
import { discussionIntent } from "../../shared/discussion-intent.js";
import {
  addressedRequest,
  requestsHostConsultation,
} from "../../shared/host-consultation.js";

export interface Recipient {
  id: string;
  name: string;
  kind: "person" | "agent";
  detail: string;
  paused?: boolean;
  offline?: boolean;
  busy?: boolean;
}
export interface MessageRoute {
  mode: "auto" | "people" | "direct";
  conversation?: boolean;
  topicRouting?: boolean;
  hostConsultation?: boolean;
  dialogue?: boolean;
  dialoguePartner?: string;
  agentIds: string[];
  participantIds: string[];
}
export interface Routing {
  collaboration: RoomAgentCollaboration;
  recipients: Recipient[];
}

export function roomRecipients(
  people: RoomParticipant[],
  data: RoomAgentCollaboration,
  selfId?: string,
): Recipient[] {
  return [
    ...people.map((p): Recipient => ({
      id: p.id,
      name: p.name,
      kind: "person",
      detail:
        p.id === selfId
          ? "You"
          : p.role === "host"
            ? data.conversation
              ? "Person · Notify host"
              : "Person · Notify only"
            : "Person",
    })),
    {
      id: "host-agent",
      name: "Host agent",
      kind: "agent",
      detail: "AI · Replies here",
      paused: data.paused,
    },
    ...data.agents.map((a): Recipient => ({
      id: a.id,
      name: a.name,
      kind: "agent",
      detail: data.ownedAgents?.some((o) => o.id === a.id)
        ? "Your agent"
        : a.ownerName + "’s agent",
      paused: data.paused || a.paused,
      offline: a.offline,
      busy: data.exchanges.some(
        (exchange) =>
          exchange.agentId === a.id && exchange.status === "pending",
      ),
    })),
  ];
}

const key = (name: string) => name.normalize("NFC").toLowerCase();
const boundary = /[\p{L}\p{M}\p{N}_@.+-]$/u;

// Look for the last @ token before the caret. Never replace text after it.
export function mentionAt(message: string, caret: number, rows: Recipient[]) {
  const before = message.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || boundary.test(before.slice(0, at))) return;
  const query = key(before.slice(at + 1));
  if (query.length > 40 || /[\r\n]/.test(query)) return;
  // A space after a complete human tag must not preselect a longer agent tag.
  if (query.endsWith(" ") && rows.some((r) => key(r.name) === query.trimEnd()))
    return;
  const matches = rows.filter((r) => key(r.name).includes(query));
  if (
    !matches.length ||
    (matches.length === 1 && key(matches[0].name) === query)
  )
    return;
  return { at, matches };
}

// A named recipient chosen from the menu stays bound to its ID even if the
// roster changes. Never reroute a stale or ambiguous tag to another owner.
export function readRecipients(
  text: string,
  rows: Recipient[],
  chosen: Recipient[],
) {
  const source = text.normalize("NFC");
  const content = unquoted(source);
  const known = [...rows, ...chosen].sort(
    (a, b) => b.name.length - a.name.length,
  );
  const targets: Recipient[] = [];
  let end = 0;
  let untagged = "";
  let error = "";
  for (const match of content.matchAll(/@/g)) {
    const at = match.index!;
    if (at < end || boundary.test(content.slice(0, at))) continue;
    const tail = content.slice(at + 1, at + 43);
    const tag = known.find(
      ({ name }) =>
        key(tail.slice(0, name.normalize("NFC").length)) === key(name) &&
        !/^[\p{L}\p{M}\p{N}_-]/u.test(tail.slice(name.normalize("NFC").length)),
    );
    if (!tag) {
      error = "Choose a name after @ or send to people only.";
      continue;
    }
    const label = key(tag.name);
    untagged += source.slice(end, at);
    end = at + 1 + tag.name.normalize("NFC").length;
    if (/^[,：:]/.test(source.slice(end))) end++;
    const options = rows.filter((r) => key(r.name) === label);
    const pinned = chosen.find((r) => key(r.name) === label);
    const target = pinned
      ? options.find((r) => r.id === pinned.id && r.kind === pinned.kind)
      : options.length === 1
        ? options[0]
        : undefined;
    if (!target) {
      error =
        options.length && !pinned
          ? "Choose which @" + tag.name + " to tag."
          : "@" + tag.name + " left. Choose another recipient.";
      continue;
    }
    if (!targets.includes(target)) targets.push(target);
  }
  return {
    targets,
    error,
    untagged: (untagged + source.slice(end)).trimStart(),
  };
}

export function routePreview(
  message: string,
  routing: Routing,
  chosen: Recipient[],
  peopleOnly: boolean,
  image: boolean,
) {
  if (routing.collaboration.conversation)
    return conversationPreview(message, routing, chosen, peopleOnly, image);
  const result = previewMessage(message, routing, chosen, peopleOnly, image);
  let suggestedDraft: string | undefined;
  // Older hosts require storage discussions to be phrased as requests for
  // facts. Offer a local edit only when the normal preview accepts the pair.
  // Never send a rewritten message or change the current routing decision.
  if (
    !image &&
    result.route.mode === "direct" &&
    !result.route.dialogue &&
    !result.route.hostConsultation &&
    !result.route.participantIds.length &&
    result.route.agentIds.length &&
    message.length <= MAX_AGENT_QUESTION &&
    /\b(?:local|tests?|testing|disk|storage|sessions?|environments?|caches?)\b/i.test(
      message,
    )
  ) {
    const draft = message.replace(
      /\b(what|which (?:(?:local|test|testing|old) )*(?:sessions|environments|caches|artifacts)) (?:(?:(?:we|I) can|can (?:we|I)) safely (?:remove|delete)|(?:is|are) safe to (?:remove|delete)|can (?:safely be|be safely) (?:removed|deleted))(?=[.?!]?$)/i,
      (_, subject: string) =>
        subject +
        (/^what$/i.test(subject) ? " needs" : " need") +
        " human review",
    );
    if (draft !== message) {
      const proposed = previewMessage(
        draft,
        routing,
        chosen,
        peopleOnly,
        image,
      );
      if (
        proposed.route.dialogue &&
        !proposed.blocked &&
        proposed.targets.length === result.targets.length &&
        proposed.targets.every((target, i) => target === result.targets[i])
      )
        suggestedDraft = draft;
    }
  }
  return { ...result, suggestedDraft };
}

// On conversation hosts only explicit recipients and room controls determine
// delivery. Keep the legacy preview below for hosts with the original routing.
function conversationPreview(
  message: string,
  { collaboration, recipients }: Routing,
  chosen: Recipient[],
  peopleOnly: boolean,
  image: boolean,
) {
  const { targets, error } = readRecipients(message, recipients, chosen);
  const people = targets.filter((t) => t.kind === "person");
  const agents = targets.filter((t) => t.kind === "agent");
  const mode =
    peopleOnly || collaboration.paused
      ? "people"
      : targets.length
        ? "direct"
        : "auto";
  const route: MessageRoute = {
    mode,
    conversation: true,
    agentIds: mode === "people" ? [] : agents.map((a) => a.id),
    participantIds: people.map((p) => p.id),
  };
  const preview = (hint: string, blocked = false) => ({
    hint,
    blocked,
    route,
    targets,
    suggestedDraft: undefined,
  });
  if (error && !peopleOnly) return preview(error, true);
  const guests = agents.filter((a) => a.id !== "host-agent");
  if (image)
    return mode === "people" || people.length || guests.length
      ? preview(
          "Images go to the host agent. Remove the image or clear other tags.",
          true,
        )
      : preview("Host agent receives the image");

  const names = (rows: { name: string }[]) =>
    rows.map((r) => r.name).join(", ");
  const notify = people.length ? " · Notify " + names(people) : "";
  if (mode === "people") {
    if (message.length > MAX_AGENT_ANSWER)
      return preview(
        `Shorten your chat message to ${MAX_AGENT_ANSWER} characters.`,
        true,
      );
    return preview(
      (collaboration.paused
        ? "Agents paused by host · People only"
        : "People only") + notify,
    );
  }
  const paused = guests.find((a) => a.paused);
  if (paused)
    return preview(
      `@${paused.name} is paused. Choose another recipient.`,
      true,
    );
  const selected =
    mode === "auto"
      ? conversationAgents(
          collaboration.agents,
          collaboration.ownedAgents?.map((a) => a.id) ?? [],
        )
      : guests;
  if (selected.length && message.length > MAX_AGENT_QUESTION)
    return preview(
      `Shorten your message to ${MAX_AGENT_QUESTION} characters for guest agents.`,
      true,
    );
  const queued = selected.filter(
    (a) => a.offline || recipients.some((r) => r.id === a.id && r.busy),
  );
  const audience = ["Host agent", ...selected.map((a) => a.name)];
  return preview(
    "Send to " +
      audience.join(", ") +
      notify +
      (queued.length ? " · Queued for " + names(queued) : ""),
  );
}

function previewMessage(
  message: string,
  routing: Routing,
  chosen: Recipient[],
  peopleOnly: boolean,
  image: boolean,
) {
  const { collaboration: data, recipients } = routing;
  const { targets, error, untagged } = readRecipients(
    message,
    recipients,
    chosen,
  );
  const agents = targets.filter((t) => t.kind === "agent");
  const people = targets.filter((t) => t.kind === "person");
  const route: MessageRoute = {
    mode:
      peopleOnly || (data.paused && !targets.length)
        ? "people"
        : targets.length
          ? "direct"
          : "auto",
    agentIds: peopleOnly ? [] : agents.map((t) => t.id),
    participantIds: people.map((t) => t.id),
  };
  const topicRouting = data.topicRouting === true;
  if (route.mode === "auto" && topicRouting) route.topicRouting = true;
  const names = (list: Recipient[]) => list.map((t) => t.name).join(", ");
  const preview = (hint: string, blocked = false) => ({
    hint,
    blocked,
    route,
    targets,
  });
  // The host checks every requested agent before dispatching any of them.
  // Consult the current roster, not the snapshot held by a previously chosen tag.
  const busyPreview = (selected: { id: string }[]) => {
    const busy = recipients.find(
      (row) => row.busy && selected.some((agent) => agent.id === row.id),
    );
    if (busy)
      return preview(
        `@${busy.name} is busy. Wait or choose another recipient.`,
        true,
      );
  };
  if (error && !peopleOnly) return preview(error, true);
  if (image) {
    if (
      peopleOnly ||
      data.paused ||
      people.length ||
      agents.some((t) => t.id !== "host-agent")
    )
      return preview(
        "Images go to the host agent. Remove the image or clear other tags.",
        true,
      );
    return preview("Host agent receives the image");
  }
  if (agents.length && !peopleOnly) {
    const paused = agents.find((a) => a.paused);
    if (paused)
      return preview(
        `@${paused.name} is paused. Choose another recipient.`,
        true,
      );
    const host = agents.some((a) => a.id === "host-agent");
    if (!untagged.trim())
      return preview("Add a question after the name.", true);
    if ((!host || agents.length > 1) && message.length > MAX_AGENT_QUESTION)
      return preview(
        `Shorten your agent question to ${MAX_AGENT_QUESTION} characters.`,
        true,
      );
    let intent = discussionIntent(untagged, route.agentIds, data.agents);
    // “Ask your questions about …” needs a second addressee on 0.3.3.
    // Preview the only possible partner, preserving the original message.
    // Both sides still validate the invitation and its topic independently.
    const inferHost =
      !intent &&
      !host &&
      agents.length === 1 &&
      !people.length &&
      /^ask your questions /i.test(addressedRequest(untagged));
    if (inferHost)
      intent = discussionIntent(
        untagged,
        [...route.agentIds, "host-agent"],
        data.agents,
      );
    if (intent) {
      if (data.dialogue !== true)
        return preview(
          "Ask the host to update Paseo Rooms for agent discussions.",
          true,
        );
      if (intent === "ambiguous" || (inferHost && data.agents.length !== 1))
        return preview(
          "Tag the two agents you want to chat with each other.",
          true,
        );
      const byId = (id: string) =>
        recipients.find((r) => r.kind === "agent" && r.id === id);
      const first = byId(intent.first);
      const second = byId(intent.second);
      if (!first || !second)
        return preview("An agent left. Tag both agents again.", true);
      const unavailable = [first, second].find((r) => r.paused || r.offline);
      if (unavailable)
        return preview(
          `@${unavailable.name} is ${unavailable.paused ? "paused" : "offline"}. Choose another agent.`,
          true,
        );
      const busy = busyPreview([first, second]);
      if (busy) return busy;
      // Pin the previewed partner for host-side revalidation.
      if (inferHost) route.agentIds.push(intent.second);
      route.dialogue = true;
      route.dialoguePartner = intent.second;
      const parts = [
        `${first.name} and ${second.name} will discuss ${intent.topic === "Current work" ? "current work" : intent.topic}`,
      ];
      if (people.length) parts.push("Notify " + names(people));
      return preview(parts.join(" · "));
    }
    if (host && agents.length > 1)
      return preview("Ask the host agent separately.", true);
    const busy = busyPreview(agents);
    if (busy) return busy;
    const offline = agents.filter((a) => a.offline);
    const consult =
      data.hostConsultation &&
      !host &&
      agents.length === 1 &&
      requestsHostConsultation(untagged);
    if (consult) route.hostConsultation = true;
    const parts = [
      consult
        ? names(agents) + " will check with Host agent"
        : names(agents) + (agents.length === 1 ? " answers" : " answer"),
    ];
    if (people.length) parts.push("Notify " + names(people));
    if (offline.length)
      parts.push("Queued for " + names(offline) + " until online");
    return preview(parts.join(" · "));
  }
  if (!message.trim() && !peopleOnly && !data.paused)
    return preview("Type @ to choose who replies");
  if (
    peopleOnly ||
    data.paused ||
    people.length ||
    isQuietMessage(message, topicRouting)
  ) {
    if (message.length > MAX_AGENT_ANSWER)
      return preview(
        `Shorten your chat message to ${MAX_AGENT_ANSWER} characters.`,
        true,
      );
    if (
      people.length === 1 &&
      people[0].id === "host" &&
      !peopleOnly &&
      !data.paused
    )
      return preview(
        "Notifies the host only · Tag @Host agent for an AI reply",
      );
    if (people.length)
      return preview("Notify " + names(people) + " · No agents");
    if (data.paused) return preview("Agents paused by host · People only");
    return preview(peopleOnly ? "No agents will reply" : "No reply needed");
  }
  const suggested =
    message && message.length <= MAX_AGENT_QUESTION
      ? suggestedAgents(
          message,
          data.agents,
          data.ownedAgents?.map((a) => a.id) ?? [],
          topicRouting,
        )
      : [];
  const busy = busyPreview(suggested);
  if (busy) return busy;
  return preview(
    suggested.length
      ? "Checking with " + suggested.map((a) => a.name).join(", ")
      : "Host agent answers",
  );
}
