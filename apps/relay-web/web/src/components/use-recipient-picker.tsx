import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  mentionAt,
  readRecipients,
  routePreview,
  type Routing,
  type Recipient,
} from "../recipients";
import { ParticipantAvatar } from "./Participants";
import { AgentAvatar } from "./AgentAvatar";

interface PickerProps {
  routing?: Routing;
  textarea: RefObject<HTMLTextAreaElement | null>;
  message: string;
  setMessage: (next: string) => void;
  image: boolean;
  locked: boolean;
  mention?: Pick<Recipient, "id" | "kind" | "name">;
}

type Choice = Recipient | "people" | "auto";
const noRecipients: Recipient[] = [];

// Keep an explicitly selected person distinct from @Host agent, even when
// the next word in the message happens to be "agent".
function mentionText(recipient: Pick<Recipient, "id" | "kind" | "name">) {
  const person = recipient.kind === "person" && recipient.id === "host";
  return "@" + recipient.name + (person ? ", " : " ");
}

export function useRecipientPicker({
  routing,
  textarea,
  message,
  setMessage,
  image,
  locked,
  mention,
}: PickerProps) {
  const [caret, setCaret] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [active, setActive] = useState(0);
  const [peopleOnly, setPeopleOnly] = useState(false);
  const [chosen, setChosen] = useState<Recipient[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pendingCaret = useRef<number | null>(null);
  const listId = useId();
  const hintId = useId();
  const rows = routing?.recipients ?? noRecipients;
  const preview =
    routing && routePreview(message.trim(), routing, chosen, peopleOnly, image);
  const suggestedDraft = preview?.suggestedDraft;
  const query = caret === null ? undefined : mentionAt(message, caret, rows);
  const options: Choice[] = showAll
    ? ["auto", "people", ...rows]
    : (query?.matches ?? []);
  const open = !!routing && !locked && options.length > 0;
  const current = Math.min(active, options.length - 1);

  function close() {
    setCaret(null);
    setShowAll(false);
    setActive(0);
  }
  function reset() {
    close();
    setPeopleOnly(false);
    setChosen([]);
  }
  function onInput(value: string, position: number) {
    setMessage(value);
    setShowAll(false);
    setActive(0);
    setCaret(position);
    if (routing) {
      const { targets } = readRecipients(value, rows, chosen);
      setChosen([
        ...targets,
        ...chosen.filter(
          (c) =>
            !rows.some((r) => r.id === c.id) &&
            value.toLowerCase().includes("@" + c.name.toLowerCase()),
        ),
      ]);
    }
  }
  function choose(choice: Choice) {
    close();
    const input = textarea.current;
    if (!input || locked) return;
    input.focus();
    if (typeof choice === "string") {
      setPeopleOnly(choice === "people");
      if (choice === "auto") {
        // Removing the addressing tokens is explicit. Leave the body intact.
        setMessage(readRecipients(message, rows, chosen).untagged);
        setChosen([]);
      }
      return;
    }
    const before = query && !showAll ? message.slice(0, query.at) : "";
    const after =
      query && !showAll && caret !== null ? message.slice(caret) : message;
    const prefix = before + mentionText(choice);
    setPeopleOnly(false);
    setChosen([
      choice,
      ...chosen.filter(
        (r) => r.name.toLowerCase() !== choice.name.toLowerCase(),
      ),
    ]);
    pendingCaret.current = prefix.length;
    setMessage(prefix + after.trimStart());
  }

  // Place the caret as soon as React commits the mention. A frame callback
  // can run after the next keystroke and move it back into the new text.
  useLayoutEffect(() => {
    const position = pendingCaret.current;
    if (position === null) return;
    pendingCaret.current = null;
    textarea.current?.setSelectionRange(position, position);
  });

  const lastMention = useRef(mention);
  useEffect(() => {
    if (!mention || lastMention.current === mention) return;
    lastMention.current = mention;
    if (locked) return;
    const target = rows.find(
      (r) => r.kind === mention.kind && r.id === mention.id,
    );
    setChosen((old) =>
      target ? [target, ...old.filter((r) => r.name !== target.name)] : old,
    );
    setPeopleOnly(false);
    close();
    setMessage(
      (message && !/\s$/.test(message) ? message + " " : message) +
        mentionText(mention),
    );
    textarea.current?.focus();
  }, [mention, locked, message, rows, setMessage, textarea]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (
        e.target instanceof Node &&
        !list.current?.contains(e.target) &&
        !trigger.current?.contains(e.target)
      )
        close();
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  useEffect(() => {
    if (open)
      list.current?.children[current]?.scrollIntoView({ block: "nearest" });
  }, [open, current]);

  function onKeyDown(event: KeyboardEvent) {
    if (!open || event.nativeEvent.isComposing) return false;
    switch (event.key) {
      case "Escape":
        close();
        textarea.current?.focus();
        break;
      case "ArrowDown":
      case "ArrowUp":
        setActive(
          (current + (event.key === "ArrowDown" ? 1 : -1) + options.length) %
            options.length,
        );
        break;
      case "Enter":
      case "Tab":
        if (event.shiftKey) {
          close();
          return false;
        }
        choose(options[current]);
        break;
      default:
        return false;
    }
    event.preventDefault();
    return true;
  }
  const label =
    peopleOnly || preview?.route.mode === "people"
      ? "People only"
      : preview?.route.mode === "direct"
        ? "Tagged"
        : "Auto";
  const activeId = open ? listId + "-" + current : undefined;
  return {
    onKeyDown,
    onInput,
    preview,
    reset,
    activeId,
    hintId,
    listId,
    menu: open && (
      <div
        id={listId}
        className="recipient-menu"
        ref={list}
        role="listbox"
        aria-label="Choose who responds"
      >
        {options.map((option, i) => {
          const mode = typeof option === "string";
          const detail = mode
            ? option === "auto"
              ? routing.collaboration.conversation
                ? "Clear tags · Host agent and your available agents"
                : "Clear tags · Choose relevant agents"
              : "Agents stay quiet"
            : option.detail +
              (option.paused
                ? " · Paused"
                : option.offline
                  ? " · Offline"
                  : option.busy
                    ? " · Busy"
                    : "");
          return (
            <button
              id={listId + "-" + i}
              key={mode ? option : option.kind + option.id}
              type="button"
              role="option"
              aria-selected={i === current}
              className="recipient-option"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(option)}
            >
              {mode ? (
                <span className="recipient-mode" aria-hidden="true">
                  {option === "auto" ? "✦" : "●"}
                </span>
              ) : option.kind === "agent" ? (
                <AgentAvatar />
              ) : (
                <ParticipantAvatar seed={option.id} />
              )}
              <span>
                {mode ? (
                  option === "auto" ? (
                    "Auto"
                  ) : (
                    "People only"
                  )
                ) : (
                  <bdi>@{option.name}</bdi>
                )}
              </span>
              <small>{detail}</small>
            </button>
          );
        })}
      </div>
    ),
    control: routing && (
      <button
        ref={trigger}
        className="recipient-button"
        type="button"
        disabled={locked}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={"Choose who responds · " + label}
        aria-controls={open ? listId : undefined}
        onKeyDown={onKeyDown}
        onClick={() => {
          close();
          setShowAll(!open);
        }}
      >
        {label}
        <span aria-hidden="true">⌄</span>
      </button>
    ),
    hint: preview && (
      <span
        className={
          "recipient-hint" + (preview.blocked && !open ? " blocked" : "")
        }
        aria-live="polite"
        id={hintId}
      >
        {open && !showAll ? "Choose a person or agent" : preview.hint}
        {!open && !locked && suggestedDraft && (
          <button
            type="button"
            className="recipient-suggestion"
            onClick={() => {
              onInput(suggestedDraft, suggestedDraft.length);
              pendingCaret.current = suggestedDraft.length;
              textarea.current?.focus();
            }}
          >
            Rephrase to ask both agents what needs review
          </button>
        )}
      </span>
    ),
  };
}
