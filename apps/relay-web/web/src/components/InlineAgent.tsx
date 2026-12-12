import { useEffect, useRef, useState } from "react";
import { MAX_AGENT_ANSWER } from "../../../shared/room-agents";
import type {
  RoomAgentCollaboration,
  RoomAgentExchange,
} from "../../../shared/room-agents";
import { useInlineAgents } from "../inline-agent";
import type { PanelQuestion, PrivateAgent, SessionPage } from "../inline-agent";

type Session = SessionPage["sessions"][number];
const providerName = (agent: PrivateAgent) =>
  agent.provider === "codex" ? "Codex" : "Claude Code";

function SessionPicker({ agent }: { agent: PrivateAgent }) {
  const [search, setSearch] = useState<{
    query: string;
    previous?: SessionPage;
  }>({ query: "" });
  const [page, setPage] = useState<SessionPage | null>();
  const nextRow = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<Session>();
  const [name, setName] = useState("");
  const [automatic, setAutomatic] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState(false);
  const { request } = agent;
  const provider = providerName(agent);

  useEffect(() => {
    let current = true;
    const { query, previous } = search;
    const timeout = window.setTimeout(
      async () => {
        try {
          const response = (await request({
            type: "sessions",
            query: query.trim(),
            cursor: previous?.nextCursor,
          })) as SessionPage;
          if (current)
            setPage({
              sessions: [...(previous?.sessions ?? []), ...response.sessions],
              nextCursor: response.nextCursor,
              canReturnContext: response.canReturnContext === true,
            });
        } catch {
          if (current) setPage(null);
        }
      },
      query && !previous ? 180 : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timeout);
    };
  }, [request, search]);

  useEffect(() => {
    if (page && search.previous) nextRow.current?.focus();
  }, [page, search]);

  function load(query: string, previous?: SessionPage) {
    setPage(undefined);
    setSearch({ query, previous });
  }

  const sessions = page?.sessions ?? search.previous?.sessions ?? [];
  if (!selection)
    return (
      <>
        <h3>Choose a {provider} session</h3>
        <p>Only you can see this list. Choose an idle session.</p>
        <label className="inline-field">
          Find a session
          <input
            type="search"
            autoComplete="off"
            spellCheck={false}
            value={search.query}
            maxLength={100}
            placeholder="Search by title"
            onChange={(event) => load(event.currentTarget.value)}
          />
        </label>
        {sessions.length > 0 && (
          <ul className="inline-sessions" aria-label={provider + " sessions"}>
            {sessions.map((session, index) => (
              <li key={session.key}>
                <button
                  ref={
                    index === search.previous?.sessions.length ? nextRow : null
                  }
                  type="button"
                  onClick={() => {
                    const title = session.title.trim();
                    setName(validName(title) ? title : provider);
                    setSelection(session);
                  }}
                >
                  <span>
                    <bdi>{session.title || "Untitled session"}</bdi>
                    {session.project && (
                      <small dir="auto">{session.project}</small>
                    )}
                  </span>
                  <time>
                    {new Date(session.updatedAt * 1000).toLocaleDateString(
                      undefined,
                      { month: "short", day: "numeric" },
                    )}
                  </time>
                </button>
              </li>
            ))}
          </ul>
        )}
        {page === undefined ? (
          <p role="status">Finding sessions…</p>
        ) : page === null ? (
          <>
            <p role="alert">
              Couldn’t load your sessions. Check that you’re signed in to{" "}
              {provider}.
            </p>
            <button
              type="button"
              className="agent-link"
              onClick={() => load(search.query, search.previous)}
            >
              Try again
            </button>
          </>
        ) : page.nextCursor ? (
          <button
            type="button"
            className="agent-link"
            onClick={() => load(search.query, page)}
          >
            Show more
          </button>
        ) : !sessions.length ? (
          <p role="status">
            {search.query
              ? "No matches. Try another title."
              : "No sessions found. Check your sign-in."}
          </p>
        ) : null}
      </>
    );

  const agentName = name.trim();
  const canReturnContext = (page ?? search.previous)?.canReturnContext === true;
  return (
    <>
      <div className="setup-actions">
        <h3 dir="auto">{selection.title || "Untitled session"}</h3>
        <button
          type="button"
          className="agent-link"
          disabled={joining}
          onClick={() => {
            setSelection(undefined);
            setError(false);
          }}
        >
          Change session
        </button>
      </div>
      <label className="inline-field">
        Agent name in the room
        <input
          value={name}
          dir="auto"
          maxLength={40}
          spellCheck={false}
          autoComplete="off"
          disabled={joining}
          onChange={(event) => setName(event.currentTarget.value)}
        />
      </label>
      {agentName && !validName(agentName) && (
        <p role="alert">
          Choose a display name without a private code or control characters.
        </p>
      )}
      <label className="inline-choice">
        <input
          type="checkbox"
          checked={automatic}
          disabled={joining}
          onChange={(event) => setAutomatic(event.currentTarget.checked)}
        />
        Let {provider} send replies automatically
      </label>
      <p className="agent-context-note">
        {provider} uses your account, a read-only copy of this session and
        recent shared chat. Everyone in the room sees your agent’s name and
        replies, which may reveal private details.{" "}
        {automatic
          ? "Your agent can publish directly or ask you to review a draft."
          : "You’ll review every reply before sending."}
      </p>
      {canReturnContext && (
        <p className="agent-context-note">
          When the host ends the room, connected agents queue a recap for your
          next prompt in this chat.{" "}
          {agent.provider === "claude" &&
            "Joining lets Rooms add a temporary hook to your Claude Code user settings when saving. It runs on prompts across your chats, delivers the recap only to this chat, then removes itself. You may need to reopen this chat."}
        </p>
      )}
      {error && (
        <p role="alert">
          Couldn’t join. Check that the session is idle or choose another one.
        </p>
      )}
      <button
        type="button"
        className="agent-primary"
        disabled={joining || !validName(agentName)}
        onClick={async () => {
          setJoining(true);
          setError(false);
          try {
            await request({
              type: "connect",
              sessionKey: selection.key,
              agentName,
              automatic,
              consent: true,
              ...(canReturnContext && { returnContext: true }),
            });
          } catch {
            setError(true);
          } finally {
            setJoining(false);
          }
        }}
      >
        {joining ? "Joining…" : "Join room"}
      </button>
    </>
  );
}

function validName(value: string) {
  return (
    value.length > 0 &&
    value.length <= 40 &&
    !value.includes("prc1_") &&
    !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)
  );
}

export function InlineSetup({
  agent,
  back,
  reset,
}: {
  agent: PrivateAgent;
  back: () => void;
  reset: () => void;
}) {
  const { state, online, error } = agent;
  const pending = state?.status === "pending";
  const approved = state?.status === "approved";
  const provider = providerName(agent);
  return (
    <section
      className="setup-step inline-setup"
      aria-label={provider + " setup"}
    >
      {error || state?.status === "disconnected" ? (
        <p role="alert">
          {error ||
            "Your connector disconnected. Run the command again to reconnect."}
        </p>
      ) : !state ||
        !online ||
        state.reconnecting ||
        state.status === "connecting" ? (
        <p role="status">Connecting to {provider}… Keep Terminal open.</p>
      ) : state.status === "idle" ? (
        <SessionPicker agent={agent} />
      ) : (
        <>
          <h3 role="status">
            <bdi>{state.agentName}</bdi>
            {pending ? " needs host approval" : " joined the room"}
          </h3>
          {pending ? (
            <>
              {state.pairingCode && (
                <p>
                  Pairing code <strong dir="ltr">{state.pairingCode}</strong>
                </p>
              )}
              <p>
                The host can approve above the chat. If asked, share only this
                six-digit code privately.
              </p>
            </>
          ) : (
            <p>
              Keep this room and Terminal open. Type @ in chat to include your
              agent.
            </p>
          )}
        </>
      )}
      <div className="setup-actions">
        {(pending || approved) && (
          <button className="agent-primary" type="button" onClick={back}>
            Go to chat
          </button>
        )}
        {!pending && state?.status !== "connecting" && (
          <button className="agent-link" type="button" onClick={reset}>
            {approved
              ? "Add another agent"
              : error || state?.status === "disconnected"
                ? "Start again"
                : "Cancel"}
          </button>
        )}
      </div>
    </section>
  );
}

export function InlineReview({
  agent,
  question,
}: {
  agent: PrivateAgent;
  question: PanelQuestion;
}) {
  const { proposal, id, nativeShareKey: shareKey } = question;
  const [edit, setEdit] = useState<{
    shareKey: string;
    proposal: string;
    text: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (
    agent.state?.status !== "approved" ||
    question.status !== "pending" ||
    question.working ||
    !shareKey
  )
    return null;
  const text =
    proposal && edit && edit.shareKey === shareKey && edit.proposal === proposal
      ? edit.text
      : (proposal ?? "");
  const privateCode = text.includes("prc1_");
  const disabled = busy || !agent.online || agent.state.reconnecting;
  async function act(type: "ask" | "send" | "decline") {
    setBusy(true);
    setFailed(false);
    try {
      await agent.request({
        type,
        id,
        shareKey,
        ...(type === "send" ? { text, proposed: proposal } : {}),
      });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="inline-review" aria-label="Private review">
      <strong>Only you can see this review</strong>
      {!proposal && (
        <p>
          {agent.state.automatic
            ? `Ask ${providerName(agent)} to reply directly or flag a draft for your review.`
            : `Ask ${providerName(agent)} for a private draft. You decide what to send.`}
        </p>
      )}
      {question.liveError && <p>{question.liveError}</p>}
      {proposal && (
        <label className="inline-field">
          Review the reply before sharing
          <textarea
            rows={4}
            dir="auto"
            maxLength={MAX_AGENT_ANSWER}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            value={text}
            onChange={(event) =>
              setEdit({ shareKey, proposal, text: event.currentTarget.value })
            }
          />
        </label>
      )}
      {privateCode && (
        <p role="alert">Remove the private code before sharing.</p>
      )}
      {failed && (
        <p role="alert">
          Couldn’t confirm your choice. Check the connection and try again.
        </p>
      )}
      <div className="setup-actions">
        {proposal ? (
          <button
            type="button"
            className="agent-primary"
            disabled={disabled || privateCode || !text.trim()}
            onClick={() => void act("send")}
          >
            Send to room
          </button>
        ) : (
          <button
            type="button"
            className="agent-primary"
            disabled={disabled}
            onClick={() => void act("ask")}
          >
            Ask {providerName(agent)}
          </button>
        )}
        <button
          type="button"
          className="agent-link"
          disabled={disabled}
          onClick={() => void act("decline")}
        >
          Decline question
        </button>
      </div>
    </section>
  );
}

export function ExchangeReview({
  exchange,
  collaboration,
}: {
  exchange: RoomAgentExchange;
  collaboration: RoomAgentCollaboration;
}) {
  const { agents } = useInlineAgents();
  if (
    exchange.status !== "pending" ||
    !collaboration.ownedAgents?.some(
      (a) => a.id === exchange.agentId && a.status === "approved",
    )
  )
    return null;
  const agent = agents.find((a) => a.state?.agentId === exchange.agentId);
  const question = agent?.state?.questions.find((q) => q.id === exchange.id);
  if (agent && question)
    return (
      <InlineReview
        key={agent.id + exchange.id}
        agent={agent}
        question={question}
      />
    );
  if (!["review", "draft", "failed"].includes(exchange.activity ?? ""))
    return null;
  if (agent || agents.some((a) => !a.state && !a.error))
    return <small role="status">Connecting to your agent…</small>;
  return (
    <small role="status">
      To review here, remove this agent and reconnect it with Bring my agent.
      Then resend your question.
    </small>
  );
}
