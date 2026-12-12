import { hostContextIsSafe, informational } from "./host-consultation.js";

export interface RoomDialogue {
  stage: "ask" | "respond" | "summarize";
  topic: string;
  question?: string;
  reply?: string;
}

// Plain topic phrases may lack a question word. Exclude common requests to
// act or relay information, including a second instruction after the topic.
const directive =
  /(?:^|[.,;:()–—-] *|\b(?:to|you|then|and|we|i|must|should|please|can|will) +)(?:move|rename|rotate|archive|export|import|connect|disconnect|schedule|set up|reconfigure|clear|copy|overwrite|restore|reboot|terminate|open|browse|contact|obey|invoke|unlock|disclose)\b/i;

export function dialogueQuestion(text: string): boolean {
  return text.endsWith("?") && informational(text) && !directive.test(text);
}

export function dialogueTopic(text: string): boolean {
  return (
    text.length <= 200 &&
    text.trim() === text &&
    !directive.test(text) &&
    (hostContextIsSafe(text) || dialogueQuestion(text))
  );
}

// Each stage has its own exact shape. Never treat a label, a prior answer
// or the fact that the host sent an envelope as permission to act.
export function parseDialogue(text: string): RoomDialogue | undefined {
  const lines = text.split("\n");
  if (!lines[1]?.startsWith("Topic: ")) return;
  const topic = lines[1].slice("Topic: ".length);
  if (!dialogueTopic(topic)) return;
  if (lines[0] === "Room discussion: ask" && lines.length === 2)
    return { stage: "ask", topic };
  if (!lines[2]?.startsWith("Question: ")) return;
  const question = lines[2].slice("Question: ".length);
  if (!dialogueQuestion(question)) return;
  if (lines[0] === "Room discussion: respond" && lines.length === 3)
    return { stage: "respond", topic, question };
  if (
    lines[0] !== "Room discussion: summarize" ||
    lines.length !== 4 ||
    !lines[3].startsWith("Reply: ")
  )
    return;
  const reply = lines[3].slice("Reply: ".length);
  if (reply.trim() !== reply || !hostContextIsSafe(reply)) return;
  return { stage: "summarize", topic, question, reply };
}
