import { useState } from "react";
import type { ChatBriefAgent } from "../chat-brief-agent.js";
import type { SecureInvite } from "../secure-room-client.js";
import { MAX_ROOM_NOTES, answerPairs } from "../../../shared/room-brief.js";
import { MAX_AGENT_ANSWER } from "../../../shared/room-agents.js";

const prompt =
  "From this conversation, prepare a short Q&A for a shared room. Include only facts I can share with other participants. Omit private details, credentials and speculation. Write each question and answer on consecutive lines beginning Q: and A:. Keep the whole brief under 6,000 characters.";

export function ChatBriefForm({
  app,
  invite,
  participantName,
  agent,
}: {
  app: string;
  invite: SecureInvite;
  participantName: string;
  agent: ChatBriefAgent;
}) {
  const [name, setName] = useState(
    () => participantName.slice(0, 27) + "’s chat brief",
  );
  const [brief, setBrief] = useState("");
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  const count = answerPairs(brief).length;
  return (
    <form
      className="agent-ask"
      onSubmit={(e) => {
        e.preventDefault();
        void agent.connect(invite, participantName, name, brief);
      }}
    >
      <p>
        Ask {app} for a Q&amp;A and paste only answers you’re happy to share.
        Keep this tab open to answer matches automatically. Other questions will
        come to you.
      </p>
      <button
        className="agent-secondary"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(prompt);
            setCopy("copied");
          } catch {
            setCopy("manual");
          }
        }}
      >
        {copy === "copied" ? "Prompt copied" : "Copy prompt for " + app}
      </button>
      {copy === "manual" && (
        <textarea
          aria-label="Prompt to copy"
          readOnly
          value={prompt}
          onFocus={(e) => e.target.select()}
        />
      )}
      <label>
        Name in this room
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          required
        />
      </label>
      <label>
        Approved Q&amp;A
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={4}
          maxLength={MAX_ROOM_NOTES}
          placeholder={"Q: When does the pilot start?\nA: June 8."}
          required
        />
      </label>
      <div className="brief-actions">
        <small role="status">
          {count
            ? count === 1
              ? "1 answer ready"
              : count + " answers ready"
            : "Start each question with Q: and the next line with A:."}
        </small>
        <button
          className="agent-primary"
          type="submit"
          disabled={!invite.ownerKey || !name.trim() || !count}
        >
          Connect chat brief
        </button>
      </div>
      {!invite.ownerKey && (
        <small>
          The room host needs to update the plugin to connect a chat brief.
        </small>
      )}
      {agent.state.error && <p role="status">{agent.state.error}</p>}
    </form>
  );
}

export function ConnectedBrief({ agent }: { agent: ChatBriefAgent }) {
  const { state } = agent;
  return (
    <div className="agent-ask">
      <strong>{state.name}</strong>
      <div role="status">
        {state.reconnecting ? (
          "Reconnecting your chat brief…"
        ) : state.status === "connecting" ? (
          "Connecting…"
        ) : state.status === "pairing" ? (
          <>
            Ask the host to approve pairing code <strong>{state.code}</strong>.
          </>
        ) : (
          "Connected. Keep this tab open for automatic replies."
        )}
      </div>
      {state.question && (
        <BriefQuestion
          key={state.question.id}
          agent={agent}
          question={state.question}
        />
      )}
      {state.error && <small role="status">{state.error}</small>}
      <button type="button" className="agent-link" onClick={agent.disconnect}>
        Disconnect chat brief
      </button>
    </div>
  );
}

function BriefQuestion({
  agent,
  question,
}: {
  agent: ChatBriefAgent;
  question: NonNullable<ChatBriefAgent["pendingQuestion"]>;
}) {
  const [text, setText] = useState("");
  return (
    <form
      className="agent-ask"
      tabIndex={-1}
      data-brief-question-id={question.id}
      onSubmit={(e) => {
        e.preventDefault();
        void agent.reply(question.id, text);
      }}
    >
      <strong>{question.askedBy} needs your answer</strong>
      <p>{question.text}</p>
      <label>
        Your reply
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_AGENT_ANSWER}
          rows={2}
        />
      </label>
      <div className="agent-destinations">
        <button
          type="submit"
          className="agent-primary"
          disabled={agent.state.sending || !text.trim()}
        >
          Send reply
        </button>
        <button
          type="button"
          className="agent-link"
          disabled={agent.state.sending}
          onClick={() => void agent.reply(question.id)}
        >
          Decline
        </button>
      </div>
    </form>
  );
}
