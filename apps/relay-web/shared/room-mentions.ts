const nameKey = (name: string) => name.trim().normalize("NFC").toLowerCase();
const beforeMention = /[\p{L}\p{M}\p{N}_@.+-]$/u;
const continuesName = /^[\p{L}\p{M}\p{N}_-]/u;

/** Prefer the longest matching display name. Ambiguous names cannot address one person. */
export function mentionsParticipant(
  text: string,
  name: string,
  names: readonly string[] = [name],
): boolean {
  const target = nameKey(name);
  if (!target || typeof text !== "string" || !text.includes("@")) return false;
  const roster = names
    .map(nameKey)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  if (roster.filter((candidate) => candidate === target).length !== 1)
    return false;
  const content = text.normalize("NFC").toLowerCase();
  for (const match of content.matchAll(/@/g)) {
    const at = match.index!;
    if (beforeMention.test(content.slice(Math.max(0, at - 2), at))) continue;
    const tail = content.slice(at + 1);
    const recipient = roster.find(
      (candidate) =>
        tail.startsWith(candidate) &&
        !continuesName.test(tail.slice(candidate.length)),
    );
    if (recipient === target) return true;
  }
  return false;
}
