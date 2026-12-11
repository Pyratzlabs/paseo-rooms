import { useState } from "react";
import type { ChatBriefAgent } from "../chat-brief-agent.js";
import type { SecureInvite } from "../secure-room-client.js";
import { MAX_ROOM_NOTES, answerPairs } from "../../../shared/room-brief.js";
import { MAX_AGENT_ANSWER } from "../../../shared/room-agents.js";
import { roomFacts } from "../../../shared/room-context.js";
import {
  pickNotesFile,
  readProjectNotes,
  type NotesFile,
} from "../project-notes.js";

const notesPrompt =
  "Write only the facts from this conversation I can share in a team room. Use one self-contained fact per line, including the project or topic on each line. Keep each under 420 characters, total under 6,000. Omit private details, credentials, links, headings, questions and speculation.";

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
  const [project, setProject] = useState(false);
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<NotesFile>();
  const [fileError, setFileError] = useState("");
  const [follow, setFollow] = useState(false);
  const count = project ? roomFacts(notes).length : answerPairs(brief).length;
  const ready = count && !(project && file && !follow);
  const request = project ? notesPrompt : prompt;
  return (
    <form
      className="agent-ask"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready)
          void agent.connect(
            invite,
            participantName,
            name,
            project ? notes : brief,
            project ? { file } : undefined,
          );
      }}
    >
      <div className="agent-apps" role="group" aria-label="How to answer">
        {["Exact Q&A", "Project notes"].map((label, index) => (
          <button
            type="button"
            key={label}
            aria-pressed={project === (index === 1)}
            onClick={() => {
              setProject(index === 1);
              setCopy("idle");
              setFollow(false);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {project ? (
        <p>
          Paste facts from {app}, one per line. The agent quotes a matching line
          when the answer is clear and asks you when it isn’t. Everyone in the
          room can see its replies.
        </p>
      ) : (
        <p>
          Ask {app} for a Q&amp;A and paste only answers you’re happy to share.
          Keep this tab open to answer matches automatically. Other questions
          will come to you.
        </p>
      )}
      <button
        className="agent-secondary"
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(request);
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
          value={request}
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
      {project && pickNotesFile && (
        <div className="project-source">
          <button
            type="button"
            className="agent-link"
            onClick={async () => {
              if (file) {
                setFile(undefined);
                setNotes("");
                setFollow(false);
                return;
              }
              try {
                if (!pickNotesFile) return;
                const [selected] = await pickNotesFile({
                  types: [
                    {
                      description: "Room notes",
                      accept: { "text/plain": [".txt", ".md"] },
                    },
                  ],
                });
                const text = await readProjectNotes(selected);
                setNotes(text);
                setFile(selected);
                setFollow(false);
                setFileError("");
              } catch (e) {
                if (!(e instanceof DOMException && e.name === "AbortError"))
                  setFileError(
                    "Choose a .txt or .md file with one short, shareable fact per line.",
                  );
              }
            }}
          >
            {file ? "Remove file" : "Follow a local notes file"}
          </button>
          {fileError && <p role="alert">{fileError}</p>}
          {file && (
            <label className="project-follow">
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => setFollow(e.target.checked)}
              />
              <span>
                Allow answers from <bdi>{file.name}</bdi> and its future edits.
                This tab reads the file again for each question. Only use a file
                intended for this room.
              </span>
            </label>
          )}
        </div>
      )}
      <label>
        {project
          ? file
            ? "Preview at selection"
            : "Shareable facts"
          : "Approved Q&A"}
        <textarea
          value={project ? notes : brief}
          readOnly={project && !!file}
          onChange={(e) =>
            project ? setNotes(e.target.value) : setBrief(e.target.value)
          }
          rows={4}
          maxLength={MAX_ROOM_NOTES}
          placeholder={
            project
              ? "The Atlas budget is €7,200.\nMaya owns launch support."
              : "Q: When does the pilot start?\nA: June 8."
          }
          required
        />
      </label>
      <div className="brief-actions">
        <small role="status">
          {project
            ? count
              ? count + (count === 1 ? " fact ready" : " facts ready")
              : "One fact per line, up to 420 characters each. Omit links, questions and secrets."
            : count
              ? count === 1
                ? "1 answer ready"
                : count + " answers ready"
              : "Start each question with Q: and the next line with A:."}
        </small>
        <button
          className="agent-primary"
          type="submit"
          disabled={!invite.ownerKey || !name.trim() || !ready}
        >
          {project ? "Connect project notes" : "Connect chat brief"}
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
        ) : state.following ? (
          <>
            Reading <bdi>{state.following}</bdi> for each question. Keep this
            tab open.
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
