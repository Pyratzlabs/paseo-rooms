import { useEffect, useRef, useState } from "react";
import { createAgentPeer } from "../../shared/agent-peer.js";
import {
  answerPairs,
  MAX_ROOM_NOTES,
  normalizeQuestion,
} from "../../shared/room-brief.js";
import { MAX_AGENT_ANSWER } from "../../shared/room-agents.js";
import type { SecureInvite } from "./secure-room-client.js";
import { openRoomSocket, roomWebSocketTransport } from "./room-websocket.js";
import { createClientChannel } from "./paseo-e2ee.js";
import { sanitizeDisplayName } from "./name.js";
import { roomFacts, relevantFact } from "../../shared/room-context.js";
import { readProjectNotes, type NotesFile } from "./project-notes.js";

type Question = { id: string; askedBy: string; text: string };
type BriefState = {
  status: "idle" | "connecting" | "pairing" | "ready";
  code?: string;
  reconnecting?: boolean;
  name?: string;
  error?: string;
  question?: Question;
  sending?: boolean;
  following?: string;
};
type ActiveBrief = {
  controller: AbortController;
  peer?: ReturnType<typeof createAgentPeer>;
  question?: Question;
  sending?: boolean;
};

export function useChatBriefAgent() {
  const active = useRef<ActiveBrief | null>(null);
  const [state, setState] = useState<BriefState>({ status: "idle" });
  useEffect(
    () => () => {
      const current = active.current;
      active.current = null;
      current?.controller.abort();
    },
    [],
  );

  function finish(current: ActiveBrief, error?: string) {
    if (active.current !== current) return;
    active.current = null;
    current.controller.abort();
    setState({ status: "idle", error });
  }

  function disconnect() {
    if (active.current) finish(active.current);
  }

  async function reply(id: string, answer?: string) {
    const current = active.current;
    const text = answer?.trim();
    if (
      !current?.peer ||
      current.question?.id !== id ||
      current.sending ||
      (answer !== undefined && (!text || text.length > MAX_AGENT_ANSWER))
    )
      return;
    current.sending = true;
    setState((s) => ({ ...s, sending: true, error: undefined }));
    const result = await current.peer.release(id, text);
    if (active.current !== current || current.question?.id !== id) return;
    current.sending = false;
    current.question = undefined;
    setState((s) => ({
      ...s,
      question: undefined,
      sending: false,
      error:
        result === "accepted"
          ? undefined
          : "The room could not confirm the response. Check the conversation.",
    }));
  }

  async function connect(
    invite: SecureInvite,
    participantName: string,
    rawName: string,
    notes: string,
    project?: { file?: NotesFile },
  ) {
    if (active.current) return;
    const name = sanitizeDisplayName(rawName);
    const pairs =
      !project && notes.length <= MAX_ROOM_NOTES ? answerPairs(notes) : [];
    const facts = project ? roomFacts(notes) : [];
    if (!name || (!pairs.length && !facts.length) || !invite.ownerKey) {
      setState({
        status: "idle",
        error: !invite.ownerKey
          ? "Update the host plugin to connect a chat brief."
          : project
            ? "Check your agent name and approved facts."
            : "Enter an agent name and at least one Q: and A: pair.",
      });
      return;
    }
    const current: ActiveBrief = { controller: new AbortController() };
    active.current = current;
    setState({ status: "connecting", name });
    const signal = current.controller.signal;
    const deadline = setTimeout(
      () =>
        finish(
          current,
          "Connection timed out. Try again when the host is online.",
        ),
      20_000,
    );
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(deadline);
        pairs.length = 0;
        facts.length = 0;
      },
      { once: true },
    );
    try {
      const peer = createAgentPeer(
        {
          welcome(_, code) {
            if (current !== active.current) return;
            clearTimeout(deadline);
            setState({ status: "pairing", code, name });
          },
          approve() {
            if (current === active.current)
              setState({
                status: "ready",
                name,
                following: project?.file?.name,
              });
          },
          question(id, text, askedBy) {
            if (current !== active.current || current.question) {
              finish(current, "Your chat brief disconnected from the room.");
              return;
            }
            current.question = { id, text, askedBy };
            const exact = pairs.find(
              (p) => p.question === normalizeQuestion(text),
            );
            const turn = current.question;
            const respond = async () => {
              let answer = exact?.answer;
              let error: string | undefined;
              if (project) {
                try {
                  const source = project.file
                    ? roomFacts(await readProjectNotes(project.file))
                    : facts;
                  answer = relevantFact(text, source) ?? undefined;
                } catch {
                  error =
                    "Couldn’t read the latest notes. Please answer or reconnect your file.";
                }
              }
              if (active.current !== current || current.question !== turn)
                return;
              if (answer) await reply(id, answer);
              else setState((s) => ({ ...s, question: turn, error }));
            };
            void respond();
          },
          cancel(id) {
            if (current !== active.current || current.question?.id !== id)
              return;
            current.question = undefined;
            current.sending = false;
            setState((s) => ({ ...s, question: undefined, sending: false }));
          },
          reconnecting(value) {
            if (current === active.current)
              setState((s) => ({ ...s, reconnecting: value }));
          },
          disconnect() {
            finish(current, "Your chat brief disconnected from the room.");
          },
        },
        signal,
        async (receive, lost, attempt) => {
          const ws = await openRoomSocket(
            invite.routeId,
            invite.relayOrigin,
            attempt,
          );
          attempt.throwIfAborted();
          const transport = roomWebSocketTransport(ws, {
            onClose: lost,
            onError: lost,
          });
          return createClientChannel(transport, invite.hostPublicKey, {
            onmessage: receive,
            onerror: lost,
          });
        },
      );
      current.peer = peer;
      await peer.join(
        { secret: invite.ownerKey, ownerKey: invite.ownerKey },
        name,
        participantName,
      );
    } catch {
      finish(
        current,
        "Your chat brief could not connect. Check that the host is online.",
      );
    }
  }
  return { state, pendingQuestion: state.question, connect, disconnect, reply };
}
export type ChatBriefAgent = ReturnType<typeof useChatBriefAgent>;
