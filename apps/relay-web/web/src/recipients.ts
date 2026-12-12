import {
  MAX_AGENT_ANSWER,
  MAX_AGENT_QUESTION,
  type RoomAgentCollaboration,
} from "../../shared/room-agents.js";
import {
  isQuietMessage,
  suggestedAgents,
  unquoted,
} from "../../shared/room-routing.js";
import type { RoomParticipant } from "./api.js";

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
  topicRouting?: boolean;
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
      detail: p.role === "host" ? "Host" : p.id === selfId ? "You" : "Person",
    })),
    {
      id: "host-agent",
      name: "Host agent",
      kind: "agent",
      detail: "Host’s agent",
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
    if (host && agents.length > 1)
      return preview("Ask the host agent separately.", true);
    if (!untagged.trim())
      return preview("Add a question after the name.", true);
    if (!host && message.length > MAX_AGENT_QUESTION)
      return preview(
        `Shorten your agent question to ${MAX_AGENT_QUESTION} characters.`,
        true,
      );
    const busy = busyPreview(agents);
    if (busy) return busy;
    const offline = agents.filter((a) => a.offline);
    const parts = [
      names(agents) + (agents.length === 1 ? " answers" : " answer"),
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
