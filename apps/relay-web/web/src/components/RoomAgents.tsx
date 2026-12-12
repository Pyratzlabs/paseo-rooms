import { useId, useRef, useState } from "react";
import type {
  RoomAgent,
  RoomAgentCollaboration,
} from "../../../shared/room-agents";
import { MAX_AGENT_QUESTION } from "../../../shared/room-agents";
import type { SecureInvite, SecureRoomSession } from "../secure-room-client";
import type { ChatBriefAgent } from "../chat-brief-agent";
import { ExchangeReview } from "./InlineAgent";
import { RoomLink } from "./RoomLink";
import { NavigationIcon } from "./NavigationIcon";
import { AgentAvatar, AgentName, ExchangeByline } from "./AgentAvatar";
import { ActivityLabel, AgentActivity } from "./Participants";
import "./room-agents.css";

export function AgentDirectory({
  agents,
  exchanges = [],
  working = false,
  owned,
  removing,
  online,
  removeError,
  remove,
  pause,
  paused,
  open,
}: {
  agents: RoomAgent[];
  exchanges?: RoomAgentCollaboration["exchanges"];
  working?: boolean;
  owned: NonNullable<RoomAgentCollaboration["ownedAgents"]>;
  removing: string | null;
  online: boolean;
  removeError: string | null;
  remove: (id: string) => void;
  pause?: (id: string, paused: boolean) => Promise<void>;
  paused?: boolean;
  open: (id?: string) => void;
}) {
  const [updating, setUpdating] = useState<string>();
  const [pauseError, setPauseError] = useState(false);
  const statusPrefix = useId();
  const removeButton = (id: string, name: string) => (
    <button
      className="agent-remove"
      type="button"
      aria-label={`Remove ${name} from room`}
      disabled={removing !== null}
      onClick={() => remove(id)}
    >
      {removing === id
        ? online
          ? "Removing…"
          : "Queued for removal"
        : "Remove"}
    </button>
  );
  return (
    <section className="agent-directory" aria-label="Room agents">
      <div
        className="participants-heading"
        title={`Agents (${agents.length + 1})`}
      >
        <NavigationIcon name="agents" />
        <span>Agents</span>
        <span className="participant-count">{agents.length + 1}</span>
      </div>
      {paused && (
        <small className="agent-context-note" role="status">
          Agents paused by host
        </small>
      )}
      <div className="directory-entry">
        <button
          type="button"
          className="agent-directory-row"
          disabled={!pause}
          title={pause ? "Mention @Host agent" : "Host agent"}
          aria-label={pause ? "Mention Host agent" : undefined}
          aria-describedby={`${statusPrefix}-host`}
          onClick={() => open("host-agent")}
        >
          <AgentAvatar />
          <span>
            <bdi>Host agent</bdi>
            <small id={`${statusPrefix}-host`}>
              {online && working ? (
                <ActivityLabel active>Working</ActivityLabel>
              ) : paused ? (
                "Paused"
              ) : (
                "AI assistant"
              )}
            </small>
          </span>
        </button>
      </div>
      {agents.map((agent) => {
        const pending =
          online &&
          exchanges.find(
            (exchange) =>
              exchange.agentId === agent.id && exchange.status === "pending",
          );
        const mine = owned.some((a) => a.id === agent.id);
        return (
          <div className="directory-entry" key={agent.id}>
            <button
              type="button"
              className="agent-directory-row"
              title={`${pause ? "Mention @" : ""}${agent.name} · ${agent.ownerName}`}
              aria-describedby={`${statusPrefix}-${agent.id}`}
              aria-label={
                pause
                  ? `Mention ${agent.name}, ${agent.ownerName}’s agent`
                  : undefined
              }
              onClick={() => open(agent.id)}
            >
              <AgentAvatar />
              <span>
                <bdi>{agent.name}</bdi>
                <span id={`${statusPrefix}-${agent.id}`}>
                  <small>
                    <bdi>{agent.ownerName}</bdi>
                    {agent.paused
                      ? " · Paused"
                      : agent.offline
                        ? " · Offline"
                        : ""}
                  </small>
                  {pending && !paused && !agent.paused && !agent.offline && (
                    <small>
                      <AgentActivity exchange={pending} owned={mine} />
                    </small>
                  )}
                </span>
              </span>
            </button>
            {mine && (
              <div className="agent-actions">
                {pause && (
                  <button
                    type="button"
                    className="agent-pause"
                    aria-label={`${agent.paused ? "Resume" : "Pause"} my agent ${agent.name}`}
                    disabled={!online || !!updating || removing !== null}
                    onClick={async () => {
                      setPauseError(false);
                      setUpdating(agent.id);
                      try {
                        await pause(agent.id, !agent.paused);
                      } catch {
                        setPauseError(true);
                      } finally {
                        setUpdating(undefined);
                      }
                    }}
                  >
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 16 16"
                      width="13"
                      height="13"
                      fill="currentColor"
                    >
                      {agent.paused ? (
                        <path d="M4 2 14 8 4 14Z" />
                      ) : (
                        <path d="M3 2h3.5v12H3zm6.5 0H13v12H9.5z" />
                      )}
                    </svg>
                    {updating === agent.id
                      ? "Saving…"
                      : agent.paused
                        ? "Resume"
                        : "Pause"}
                  </button>
                )}
                {removeButton(agent.id, agent.name)}
              </div>
            )}
          </div>
        );
      })}
      {owned
        .filter((agent) => agent.status === "pending")
        .map((agent) => (
          <div className="directory-entry" key={agent.id}>
            <div className="agent-directory-row">
              <AgentAvatar />
              <span>
                <bdi>{agent.name}</bdi>
                <small>Waiting for host approval</small>
              </span>
            </div>
            {removeButton(agent.id, agent.name)}
          </div>
        ))}
      {removeError && (
        <p role="alert" className="agent-context-note">
          {removeError}
        </p>
      )}
      {pauseError && (
        <p role="alert" className="agent-context-note">
          Couldn’t update your agent. Check its status and try again.
        </p>
      )}
      <button
        className="agent-link"
        type="button"
        title="Bring my agent"
        onClick={() => open()}
      >
        <NavigationIcon name="add" />
        <span>Bring my agent</span>
      </button>
    </section>
  );
}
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
            <p className="agent-plain-text">{x.question}</p>
            {x.status === "answered" ? (
              <div className="agent-reply">
                <strong>
                  <AgentName name={x.agentName} />
                </strong>
                <p className="agent-plain-text">{x.answer}</p>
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
