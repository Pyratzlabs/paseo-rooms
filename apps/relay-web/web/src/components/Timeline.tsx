import { useEffect, useState, type ChangeEvent } from "react";
import { ExchangeReview } from "./InlineAgent";
import { Markdown } from "./Markdown";
import type { RoomQuestion, RoomQuestionAnswer } from "../api";
import { visibleHostText, withThreads, type DisplayItem } from "../timeline";
import type {
  RoomAgentCollaboration,
  RoomAgentExchange,
  RoomThread,
} from "../../../shared/room-agents";
import { RoomImage } from "./RoomImage";
import { AgentActivity, ParticipantAvatar } from "./Participants";
import { AgentName, ExchangeByline } from "./AgentAvatar";
import type { RoomImageCache } from "../image-cache";

export function Timeline({
  items,
  questions,
  onAnswer,
  onAnswerPrompts,
  answering,
  imageCache = null,
  allowCopy = false,
  collaboration,
  stop,
}: {
  items: DisplayItem[];
  questions: RoomQuestion[];
  onAnswer: (question: RoomQuestion, actionId: string) => void;
  onAnswerPrompts: (
    question: RoomQuestion,
    answers: RoomQuestionAnswer[],
  ) => void;
  answering: string | null;
  imageCache?: RoomImageCache | null;
  allowCopy?: boolean;
  collaboration?: RoomAgentCollaboration;
  stop?: (id: string) => Promise<void>;
}) {
  return (
    <>
      {withThreads(
        items,
        collaboration?.threads,
        collaboration?.routing ? collaboration.exchanges : [],
      ).map((row) => {
        if ("exchange" in row) {
          const { exchange, showQuestion } = row;
          return (
            <article
              key={"exchange:" + exchange.id}
              className="chat-exchange"
              data-chat-exchange-id={exchange.id}
              tabIndex={-1}
            >
              {showQuestion && (
                <div className="message assistant-message">
                  <span className="author">
                    <ExchangeByline exchange={exchange} />
                  </span>
                  <p className="agent-plain-text">{exchange.question}</p>
                  <CopyRoomText text={exchange.question} />
                </div>
              )}
              <div className="message assistant-message">
                <DiscussionReply
                  entry={exchange}
                  exchanges={[exchange]}
                  collaboration={collaboration!}
                  stop={stop}
                />
              </div>
            </article>
          );
        }
        if ("thread" in row)
          return (
            <Discussion
              key={"thread:" + row.thread.id}
              thread={row.thread}
              collaboration={collaboration!}
              stop={stop}
            />
          );
        const { item, index } = row;
        if (item.kind === "user") {
          const author = item.author ?? "Host";
          return (
            <article
              className="message user-message"
              key={item.id}
              data-message-index={index}
              tabIndex={-1}
            >
              <div className="message-author">
                <ParticipantAvatar seed={author} />
                <bdi>{author}</bdi>
              </div>
              <Markdown text={item.text} />
              {allowCopy && item.text && <CopyRoomText text={item.text} />}
              {item.images?.map((image) => (
                <RoomImage image={image} cache={imageCache} key={image.id} />
              ))}
            </article>
          );
        }
        if (item.kind === "assistant") {
          const content = visibleHostText(item.text);
          if (!content) return null;
          return (
            <article
              className="message assistant-message"
              key={item.id}
              data-message-index={index}
              tabIndex={-1}
            >
              <span className="author">
                <AgentName
                  name={collaboration?.routing ? "Host agent" : "Agent"}
                />
              </span>
              <Markdown text={content} />
              {allowCopy && content && <CopyRoomText text={content} />}
            </article>
          );
        }
        if (item.kind === "reasoning")
          return (
            <details className="activity work-detail" key={item.id}>
              <summary>Thinking</summary>
              <div className="detail">{item.detail}</div>
            </details>
          );
        if (item.kind === "todo")
          return (
            <section className="activity" key={item.id}>
              <div className="activity-label">
                <i className="activity-mark" aria-hidden="true" />
                <span>{item.label}</span>
              </div>
              <div className="todo">
                {item.todos?.map((todo, index) => (
                  <div className={todo.done ? "done" : ""} key={index}>
                    {todo.done ? "✓" : "○"} {todo.text}
                  </div>
                ))}
              </div>
            </section>
          );
        if (item.kind === "activity" && item.label === "Agent activity")
          return null;
        return (
          <section
            className={`activity ${item.kind === "error" ? "error" : ""}`}
            key={item.id}
          >
            <div className="activity-label">
              <i className="activity-mark" aria-hidden="true" />
              <span>{"label" in item ? item.label : "Agent activity"}</span>
            </div>
          </section>
        );
      })}
      {questions.map((question) => (
        <section
          className="question"
          key={question.id}
          data-question-id={question.id}
          tabIndex={-1}
        >
          <hgroup className="question-heading">
            <h2>{question.title || "The agent has a question"}</h2>
            {question.description && <p>{question.description}</p>}
          </hgroup>
          {question.kind === "plan" && question.plan ? (
            <PlanApproval
              actions={question.actions}
              disabled={answering === question.id}
              onAnswer={(actionId) => onAnswer(question, actionId)}
              plan={question.plan}
            />
          ) : question.prompts.length ? (
            <PromptQuestions
              question={question}
              disabled={answering === question.id}
              onSubmit={(answers) => onAnswerPrompts(question, answers)}
            />
          ) : question.actions.length ? (
            <div className="question-actions">
              {question.actions.map((action) => (
                <button
                  type="button"
                  disabled={answering === question.id}
                  onClick={() => onAnswer(question, action.id)}
                  key={action.id}
                >
                  {answering === question.id
                    ? "Sending…"
                    : action.label || "Choose"}
                </button>
              ))}
            </div>
          ) : null}
        </section>
      ))}
    </>
  );
}

function Discussion({
  thread,
  collaboration,
  stop,
}: {
  thread: RoomThread;
  collaboration: RoomAgentCollaboration;
  stop?: (id: string) => Promise<void>;
}) {
  const exchanges = collaboration.exchanges.filter(
    (x) => x.discussionId === thread.id,
  );
  // Legacy dialogues store the last exchange separately as the summary.
  // A conversation keeps each public turn inline, including the final one.
  const inline = thread.conversation || thread.dialogue;
  const replies = inline
    ? exchanges.filter(
        (x) =>
          x.answer &&
          (thread.conversation ||
            x.agentName !== thread.speaker ||
            x.answer !== thread.answer),
      )
    : [];
  const finalInline =
    thread.conversation && thread.status === "answered" && replies.length > 0;
  return (
    <>
      {/* The native host's opening message already appears in the timeline. */}
      {!thread.hostInitiated && (
        <article
          className="message user-message"
          data-thread-id={thread.id}
          tabIndex={-1}
        >
          <div className="message-author">
            <ParticipantAvatar seed={thread.authorId} />
            <bdi>{thread.author}</bdi>
          </div>
          {thread.conversation ? (
            <p className="agent-plain-text">{thread.message}</p>
          ) : (
            <Markdown text={thread.message} />
          )}
          <CopyRoomText text={thread.message} />
        </article>
      )}
      {replies.map((x, index) => (
        <article
          key={x.id}
          className="message assistant-message"
          data-chat-exchange-id={x.id}
          data-thread-id={
            thread.hostInitiated && index === 0 ? thread.id : undefined
          }
          data-thread-reply={
            finalInline && index === replies.length - 1 ? thread.id : undefined
          }
          tabIndex={-1}
        >
          <span className="author">
            <AgentName
              name={x.agentId === "host-agent" ? "Host agent" : x.agentName}
            />
          </span>
          <p className="agent-plain-text">{x.answer}</p>
          <CopyRoomText text={x.answer!} />
        </article>
      ))}
      {!thread.conversation &&
        exchanges.map((turn) =>
          turn.hostAnswer ? (
            <article
              className="message assistant-message"
              key={"host:" + turn.id}
            >
              <span className="author">
                <AgentName name="Host agent" /> · Reply to{" "}
                <bdi>{turn.agentName}</bdi>
              </span>
              <p className="agent-plain-text">{turn.hostAnswer}</p>
              <CopyRoomText text={turn.hostAnswer} />
            </article>
          ) : null,
        )}
      {!finalInline && thread.status !== "sent" && (
        <article
          className="message assistant-message"
          data-thread-id={
            thread.hostInitiated && !replies.length ? thread.id : undefined
          }
          data-thread-reply={thread.id}
          tabIndex={-1}
        >
          <DiscussionReply
            entry={thread}
            exchanges={exchanges}
            collaboration={collaboration}
            stop={stop}
          />
          {!inline && exchanges.length > 0 && (
            <details
              className="discussion-details work-detail"
              onToggle={(event) => {
                if (event.currentTarget.open)
                  event.currentTarget.scrollIntoView({ block: "nearest" });
              }}
            >
              <summary>
                Agent discussion · {exchanges.length}{" "}
                {exchanges.length === 1 ? "question" : "questions"}
              </summary>
              {exchanges.map((x) => (
                <div key={x.id} className="discussion-turn">
                  <strong>
                    <ExchangeByline exchange={x} thread={thread} />
                  </strong>
                  <p className="agent-plain-text">{x.question}</p>
                  {x.answer ? (
                    <>
                      <strong>
                        <AgentName name={x.agentName} />
                      </strong>
                      <p className="agent-plain-text">{x.answer}</p>
                    </>
                  ) : (
                    <small>
                      {x.status === "pending" ? "Awaiting reply…" : "Closed"}
                    </small>
                  )}
                </div>
              ))}
            </details>
          )}
        </article>
      )}
    </>
  );
}

function DiscussionReply({
  entry,
  exchanges,
  collaboration,
  stop,
}: {
  entry: RoomThread | RoomAgentExchange;
  exchanges: RoomAgentExchange[];
  collaboration: RoomAgentCollaboration;
  stop?: (id: string) => Promise<void>;
}) {
  const [stopping, setStopping] = useState(false);
  const [failed, setFailed] = useState(false);
  const waiting = exchanges.filter((x) => x.status === "pending");
  const pending = entry.status === "pending";
  return (
    <>
      {pending && (
        <div className="discussion-progress">
          <div className="discussion-states" role="status">
            {waiting.length
              ? waiting.map((x) => {
                  const agent = collaboration.agents.find(
                    (a) => a.id === x.agentId,
                  );
                  return (
                    <div className="discussion-state" key={x.id}>
                      <AgentName name={x.agentName} />
                      {agent?.offline ? (
                        "Waiting to reconnect"
                      ) : agent?.paused || collaboration.paused ? (
                        "Paused"
                      ) : (
                        <AgentActivity
                          exchange={x}
                          owned={
                            !!collaboration.ownedAgents?.some(
                              (a) => a.id === x.agentId,
                            )
                          }
                          inChat
                        />
                      )}
                    </div>
                  );
                })
              : "Gathering replies…"}
          </div>
          <button
            type="button"
            className="discussion-stop"
            aria-label="Stop discussion"
            disabled={!stop || stopping}
            onClick={async () => {
              if (!stop) return;
              setStopping(true);
              setFailed(false);
              try {
                await stop(entry.id);
              } catch {
                setFailed(true);
              } finally {
                setStopping(false);
              }
            }}
          >
            {stopping ? "Stopping…" : "Stop"}
          </button>
        </div>
      )}
      {pending &&
        waiting.map((x) => (
          <ExchangeReview
            key={x.id}
            exchange={x}
            collaboration={collaboration}
          />
        ))}
      {pending && failed && (
        <p role="alert">Couldn’t stop the discussion. Try again.</p>
      )}
      {entry.status === "closed" && (
        <small className="discussion-closed">Discussion closed</small>
      )}
      {entry.status === "answered" && entry.answer && (
        <>
          <span className="author">
            {"agentName" in entry ? (
              <>
                <AgentName name={entry.agentName} /> · Reply to{" "}
                <bdi>{entry.askedBy}</bdi>
              </>
            ) : entry.conversation ? (
              <AgentName name={entry.speaker ?? "Agent"} />
            ) : entry.speaker && entry.speaker !== "Room summary" ? (
              <AgentName name={entry.speaker} />
            ) : (
              "Room summary"
            )}
          </span>
          <p className="agent-plain-text">{entry.answer}</p>
          <CopyRoomText text={entry.answer} />
        </>
      )}
    </>
  );
}

function CopyRoomText({ text }: { text: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);
  return (
    <div className="message-copy">
      <button
        type="button"
        className="agent-link"
        aria-label="Copy room message"
        title={status === "copied" ? "Copied" : "Copy message"}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus("copied");
          } catch {
            setStatus("manual");
          }
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          {status === "copied" ? (
            <path d="m5 12 4 4L19 6" />
          ) : (
            <>
              <rect x="8" y="8" width="13" height="13" rx="3" />
              <path d="M15 5a2 2 0 0 0-2-2H6a3 3 0 0 0-3 3v7a2 2 0 0 0 2 2" />
            </>
          )}
        </svg>
        <span className="agent-field-label" role="status">
          {status === "copied" && "Copied"}
        </span>
      </button>
      {status === "manual" && (
        <textarea
          readOnly
          aria-label="Select message to copy"
          value={text}
          onFocus={(e) => e.target.select()}
        />
      )}
    </div>
  );
}

function PlanApproval({
  actions,
  disabled,
  onAnswer,
  plan,
}: {
  actions: RoomQuestion["actions"];
  disabled: boolean;
  onAnswer: (actionId: string) => void;
  plan: string;
}) {
  return (
    <div className="plan-approval">
      <div className="plan-markdown">
        <Markdown text={plan} />
      </div>
      <p className="plan-prompt">How would you like to proceed?</p>
      <div className="plan-actions">
        {actions.map((action) => (
          <button
            className={
              action.id === "implement" ? "plan-implement" : "plan-reject"
            }
            disabled={disabled}
            key={action.id}
            onClick={() => onAnswer(action.id)}
            type="button"
          >
            {disabled ? "Sending…" : action.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PromptQuestions({
  question,
  disabled,
  onSubmit,
}: {
  question: RoomQuestion;
  disabled: boolean;
  onSubmit: (answers: RoomQuestionAnswer[]) => void;
}) {
  const [selected, setSelected] = useState<Record<number, string[]>>({});
  const [other, setOther] = useState<Record<number, string>>({});
  const [activePrompt, setActivePrompt] = useState(0);
  const prompt = question.prompts[activePrompt];
  const answered = question.prompts.map(
    (item, index) =>
      (selected[index]?.length ?? 0) > 0 ||
      Boolean(other[index]?.trim()) ||
      item.allowEmpty === true,
  );
  const complete = answered.every(Boolean);

  function choose(index: number, label: string, multiSelect: boolean) {
    setSelected((current) => {
      const currentLabels = current[index] ?? [];
      const next = multiSelect
        ? currentLabels.includes(label)
          ? currentLabels.filter((value) => value !== label)
          : [...currentLabels, label]
        : [label];
      return { ...current, [index]: next };
    });
    if (!multiSelect) setOther((current) => ({ ...current, [index]: "" }));
  }

  function writeOther(index: number, value: string, multiSelect: boolean) {
    setOther((current) => ({ ...current, [index]: value }));
    if (!multiSelect) setSelected((current) => ({ ...current, [index]: [] }));
  }

  const activeComplete = answered[activePrompt] ?? false;
  const textInputProps = {
    "aria-label": prompt.options.length
      ? `${prompt.header} other answer`
      : prompt.header,
    className: "other-answer",
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      writeOther(activePrompt, event.target.value, prompt.multiSelect),
    placeholder:
      prompt.placeholder ??
      (prompt.options.length ? "Other..." : "Your answer..."),
    value: other[activePrompt] ?? "",
  };
  const submitLabel =
    question.prompts.length === 1 &&
    prompt.allowEmpty &&
    !selected[0]?.length &&
    !other[0]?.trim()
      ? (prompt.dismissLabel ?? "Submit answers")
      : "Submit answers";

  return (
    <div className="prompt-questions">
      {question.prompts.length > 1 && (
        <div aria-label="Questions" className="prompt-tabs" role="tablist">
          {question.prompts.map((item, index) => (
            <button
              aria-selected={activePrompt === index}
              className={activePrompt === index ? "active" : undefined}
              key={`${index}:${item.header}`}
              onClick={() => setActivePrompt(index)}
              role="tab"
              type="button"
            >
              {item.header}
            </button>
          ))}
        </div>
      )}
      <fieldset className="prompt-question" disabled={disabled}>
        <legend>{prompt.question}</legend>
        {prompt.options.map((option) => {
          const checked = (selected[activePrompt] ?? []).includes(option.label);
          return (
            <label className="prompt-option" key={option.label}>
              <input
                checked={checked}
                name={`${question.id}:${activePrompt}`}
                onChange={() =>
                  choose(activePrompt, option.label, prompt.multiSelect)
                }
                type={prompt.multiSelect ? "checkbox" : "radio"}
              />
              <span>
                <strong>{option.label}</strong>
                {option.description && <small>{option.description}</small>}
              </span>
            </label>
          );
        })}
        {prompt.allowOther &&
          (prompt.multiline ? (
            <textarea {...textInputProps} rows={5} />
          ) : (
            <input {...textInputProps} type="text" />
          ))}
      </fieldset>
      {activePrompt < question.prompts.length - 1 ? (
        <button
          className="prompt-submit"
          disabled={disabled || !activeComplete}
          onClick={() => setActivePrompt((index) => index + 1)}
          type="button"
        >
          Next
        </button>
      ) : (
        <button
          className="prompt-submit"
          disabled={disabled || !complete}
          onClick={() =>
            onSubmit(
              question.prompts.map((_, questionIndex) => ({
                questionIndex,
                optionLabels: selected[questionIndex] ?? [],
                ...(other[questionIndex]?.trim()
                  ? { other: other[questionIndex].trim() }
                  : {}),
              })),
            )
          }
          type="button"
        >
          {disabled ? "Sending…" : submitLabel}
        </button>
      )}
    </div>
  );
}
