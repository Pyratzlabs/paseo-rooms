import { randomUUID } from "node:crypto";

type Details =
  | {
      kind: "admission";
      room: string;
      agent: string;
      owner: string;
      code: string;
    }
  | { kind: "question"; room: string; from: string; text: string }
  | { kind: "mention" | "result"; room: string; from: string; text: string };
export type AttentionItem = Details & { id: string };
export type AttentionAction =
  | { action: "approve" | "decline" | "dismiss" }
  | { action: "answer"; text: string };
type Entry = {
  agentId: string;
  scope: string;
  key: string;
  item: AttentionItem;
  act: (action: AttentionAction) => Promise<void> | void;
};
type Listener = (agentId: string, added?: AttentionItem) => void;

// This inbox is local to the Paseo host. Only its plugin subscription exposes
// display data. Room guests cannot see items or invoke their action callbacks.
const entries = new Map<string, Entry>();
const listeners = new Set<Listener>();
function changed(agentId: string, added?: AttentionItem) {
  for (const listener of listeners) listener(agentId, added);
}
export function watchRoomAttention(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function roomAttentionFor(agentId: string) {
  return Array.from(entries.values())
    .filter((e) => e.agentId === agentId)
    .map((e) => e.item);
}
export function clearRoomAttention(scope: string, key?: string) {
  const affected = new Set<string>();
  for (const [id, e] of entries) {
    if (e.scope === scope && (key === undefined || e.key === key)) {
      entries.delete(id);
      affected.add(e.agentId);
    }
  }
  for (const agentId of affected) changed(agentId);
}
export function requestRoomAttention(
  agentId: string,
  scope: string,
  key: string,
  details: Details,
  act: Entry["act"],
) {
  const prior = Array.from(entries.values()).find(
    (e) => e.scope === scope && e.key === key,
  );
  // Coalesce @Host messages from the same room and invalidate the old dismiss button.
  if (prior) entries.delete(prior.item.id);
  const item = { ...details, id: randomUUID() };
  entries.set(item.id, { agentId, scope, key, item, act });
  changed(agentId, item);
}
export async function actOnRoomAttention(
  agentId: string,
  id: string,
  action: AttentionAction,
) {
  const e = entries.get(id);
  if (!e || e.agentId !== agentId)
    throw new Error("This room request has closed.");
  if (
    action.action === "dismiss" &&
    (e.item.kind === "mention" || e.item.kind === "result")
  ) {
    clearRoomAttention(e.scope, e.key);
    return;
  }
  if (
    (e.item.kind === "admission" &&
      (action.action === "approve" || action.action === "decline")) ||
    (e.item.kind === "question" &&
      (action.action === "answer" || action.action === "decline"))
  ) {
    await e.act(action);
    return;
  }
  throw new Error("This action is unavailable for that room request.");
}
