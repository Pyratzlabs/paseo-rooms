import type { ConversationHost } from "./conversation-host.js";
import { dialogueQuestion, dialogueTopic } from "../shared/agent-dialogue.js";
import {
  hostReplyFacts,
  requestsHostConsultation,
} from "../shared/host-consultation.js";

type HostResult =
  string | { reason: "busy" | "timeout" | "review" } | undefined;
export type ConsultHost = (
  question: string,
  signal: AbortSignal,
  peerQuestion?: string,
) => Promise<HostResult>;

// Older clients expect a short field in the guest's question. Use the same
// isolated model as normal chat, without starting or observing a native turn.
export function consultHost(host: ConversationHost): ConsultHost {
  return async (question, signal, peerQuestion) => {
    if (
      signal.aborted ||
      (peerQuestion !== undefined
        ? !dialogueTopic(question) || !dialogueQuestion(peerQuestion)
        : !requestsHostConsultation(question))
    )
      return;
    const timeout = AbortSignal.timeout(90_000);
    try {
      const answer = await host(
        {
          speaker: peerQuestion ? "Guest agent" : "Guest",
          text: peerQuestion ?? question,
          context: peerQuestion ? question : "",
          fromAgent: !!peerQuestion,
          peers: [],
        },
        AbortSignal.any([signal, timeout]),
      );
      return hostReplyFacts(answer) ?? { reason: "review" };
    } catch {
      return timeout.aborted ? { reason: "timeout" } : undefined;
    }
  };
}
