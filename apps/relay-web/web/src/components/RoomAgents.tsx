import { useId, useRef, useState } from "react";
import type { RoomAgentCollaboration } from "../../../shared/room-agents";
import { MAX_AGENT_QUESTION } from "../../../shared/room-agents";
import type { SecureInvite, SecureRoomSession } from "../secure-room-client";
import type { ChatBriefAgent } from "../chat-brief-agent";
import { ExchangeReview } from "./InlineAgent";
import { Markdown } from "./Markdown";
import { RoomLink } from "./RoomLink";
import { AgentName, ExchangeByline } from "./AgentAvatar";
import { AgentActivity } from "./Participants";
import "./room-agents.css";

export function AgentConversation({
  roomName,
  data,
  selected,
  onSelect,
  onAsked,
  invite,
  participantName,
  briefAgent,
  session,
  stop,
  enabled,
  back,
}: {
  roomName: string;
  data: RoomAgentCollaboration;
  selected: string;
  onSelect: (id: string) => void;
  onAsked: (id: string) => void;
  invite: SecureInvite;
  participantName: string;
  briefAgent: ChatBriefAgent;
  session: SecureRoomSession | null;
  stop?: (id: string) => Promise<void>;
  enabled: boolean;
  back: () => void;
}) {
  const [partner, setPartner] = useState("");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [error, setError] = useState("");
  const field = useId();
  // A disconnected recipient must never silently redirect a drafted question.
  const recipient = data.agents.find((a) => a.id === selected);
  const companion = data.agents.find(
    (a) => a.id === partner && a.id !== selected,
  );
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    if (
      !enabled ||
      !session ||
      !recipient ||
      !question.trim() ||
      sending.current ||
      (partner && !companion)
    )
      return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      onAsked(
        await session.askAgent(recipient.id, question.trim(), companion?.id),
      );
      setQuestion("");
    } catch {
      setError(
        "The question could not be confirmed. Check the conversation before trying again.",
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="room-thread consultation-thread"
      aria-label="Room agents"
    >
      <div className="consultation-top">
        <h2>Room agents</h2>
        <button className="agent-link" onClick={back} type="button">
          Back to chat
        </button>
      </div>
      <div className="consultation-history">
        <RoomLink
          roomName={roomName}
          online={enabled}
          invite={invite}
          participantName={participantName}
          owned={data.ownedAgents ?? []}
          back={back}
          briefAgent={briefAgent}
          expanded={!selected}
        />
        {data.exchanges.map((x) => (
          <article
            key={x.id}
            className="agent-exchange"
            data-exchange-id={x.id}
            tabIndex={-1}
          >
            <p className="agent-byline">
              <ExchangeByline
                exchange={x}
                thread={data.threads?.find(
                  (thread) => thread.id === x.discussionId,
                )}
              />
            </p>
            <Markdown text={x.question} />
            {x.status === "answered" ? (
              <div className="agent-reply">
                <strong>
                  <AgentName name={x.agentName} />
                </strong>
                {x.answer && <Markdown text={x.answer} />}
              </div>
            ) : (
              <small>
                {x.status === "closed" ? (
                  "Closed"
                ) : (
                  <AgentActivity
                    exchange={x}
                    owned={!!data.ownedAgents?.some((a) => a.id === x.agentId)}
                    inChat
                  />
                )}
              </small>
            )}
            <ExchangeReview exchange={x} collaboration={data} />
            {x.status === "pending" && (
              <button
                className="agent-link"
                type="button"
                disabled={!stop}
                onClick={() => {
                  void stop?.(x.discussionId ?? x.id).catch(() =>
                    setError("Could not stop the discussion. Try again."),
                  );
                }}
              >
                {x.discussionId ? "Stop discussion" : "Stop question"}
              </button>
            )}
          </article>
        ))}
      </div>
      {data.agents.length > 0 && !data.routing && (
        <form className="agent-ask" onSubmit={ask}>
          <div className="agent-destinations">
            <label>
              <span id={`${field}-recipient`}>Ask</span>
              <select
                aria-labelledby={`${field}-recipient`}
                value={recipient?.id ?? ""}
                onChange={(e) => {
                  onSelect(e.target.value);
                  setPartner("");
                }}
              >
                <option value="">Choose an agent</option>
                {data.agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.ownerName}
                  </option>
                ))}
              </select>
            </label>
            {(data.agents.length > 1 || partner) && (
              <label>
                <span id={`${field}-partner`}>Follow-up from</span>
                <select
                  aria-labelledby={`${field}-partner`}
                  value={companion?.id ?? (partner ? "unavailable" : "")}
                  onChange={(e) => setPartner(e.target.value)}
                >
                  <option value="">No follow-up</option>
                  {partner && !companion && (
                    <option value="unavailable" disabled>
                      Agent disconnected
                    </option>
                  )}
                  {data.agents
                    .filter((a) => a.id !== selected)
                    .map((a) => (
                      <option value={a.id} key={a.id}>
                        {a.name} · {a.ownerName}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          <label className="agent-field-label" htmlFor={field}>
            Question for the selected agent
          </label>
          <textarea
            id={field}
            maxLength={MAX_AGENT_QUESTION}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a question…"
            rows={2}
          />
          {partner && <small>The second agent can ask one follow-up.</small>}
          <button
            type="submit"
            className="agent-primary"
            disabled={
              !enabled ||
              busy ||
              !recipient ||
              !question.trim() ||
              !!(partner && !companion)
            }
          >
            Ask agent
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
