import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  IMAGE_MIME_TYPES,
  MAX_IMAGE_BYTES,
  isImageMime,
  type SubmissionReceipt,
} from "../../../shared/room-attachments.js";
import { validateImage } from "../../../src/image-validation.js";
import type { MessageRoute, Routing, Recipient } from "../recipients";
import { useRecipientPicker } from "./use-recipient-picker";
import "./composer.css";

// Only report that a person is editing. Drafts and programmatic tag changes
// stay local. Throttle refreshes while the person continues to type.
function useTyping(connected: boolean, send?: (typing: boolean) => void) {
  const idleTimer = useRef<number | undefined>(undefined);
  const lastSent = useRef(0);
  const stop = useCallback(() => {
    if (idleTimer.current === undefined) return;
    window.clearTimeout(idleTimer.current);
    idleTimer.current = undefined;
    send?.(false);
  }, [send]);
  useEffect(() => {
    if (!connected || !send) return;
    function onVisibilityChange() {
      if (document.hidden) stop();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      stop();
    };
  }, [connected, send, stop]);
  function update(hasText: boolean) {
    if (!hasText || !connected || !send) return stop();
    const now = performance.now();
    if (idleTimer.current === undefined || now - lastSent.current >= 2000) {
      send(true);
      lastSent.current = now;
    }
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(stop, 3000);
  }
  return { update, stop };
}

export function Composer({
  onSend,
  sendTyping,
  error,
  images = false,
  connected = true,
  mention,
  routing,
}: {
  onSend: (
    message: string,
    file: File | null,
    key: string,
    progress: (value: number) => void,
    route?: MessageRoute,
  ) => Promise<SubmissionReceipt | void>;
  sendTyping?: (typing: boolean) => void;
  error: string | null;
  images?: boolean;
  connected?: boolean;
  mention?: Pick<Recipient, "id" | "kind" | "name">;
  routing?: Routing;
}) {
  const [message, setMessage] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState<string | null>(null),
    [sending, setSending] = useState(false),
    [progress, setProgress] = useState<number | null>(null),
    [attachmentError, setAttachmentError] = useState<string | null>(null),
    [uncertain, setUncertain] = useState(false),
    [validating, setValidating] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null),
    picker = useRef<HTMLInputElement>(null),
    submissionKey = useRef(crypto.randomUUID().replaceAll("-", "")),
    selection = useRef(0),
    validatingRef = useRef(false),
    sendingRef = useRef(false);
  const helpId = useId();
  const locked = sending || uncertain || validating;
  const typing = useTyping(connected, sendTyping);
  const recipients = useRecipientPicker({
    routing,
    textarea,
    message,
    setMessage,
    mention,
    image: !!file,
    locked,
  });
  useEffect(() => {
    if (!textarea.current) return;
    textarea.current.style.height = "auto";
    if (!message) return;
    textarea.current.style.height = `${Math.min(textarea.current.scrollHeight, 160)}px`;
  }, [message]);
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(
    () => () => {
      selection.current++;
    },
    [],
  );
  async function attach(candidate: File) {
    if (sendingRef.current || validatingRef.current || uncertain || !images)
      return;
    validatingRef.current = true;
    setValidating(true);
    const attempt = ++selection.current;
    setAttachmentError(null);
    try {
      if (
        !isImageMime(candidate.type) ||
        candidate.size < 1 ||
        candidate.size > MAX_IMAGE_BYTES
      )
        throw new Error("invalid_image");
      validateImage(
        new Uint8Array(await candidate.arrayBuffer()),
        candidate.type,
      );
      const bitmap = await createImageBitmap(candidate);
      bitmap.close();
      if (attempt === selection.current) {
        setFile(candidate);
        submissionKey.current = crypto.randomUUID().replaceAll("-", "");
      }
    } catch {
      if (attempt === selection.current)
        setAttachmentError(
          "Choose a valid, still PNG, JPEG, or WebP image up to 2 MiB (maximum 8192 px per side and 16 million pixels).",
        );
    } finally {
      if (attempt === selection.current) {
        validatingRef.current = false;
        setValidating(false);
      }
    }
  }
  async function submit() {
    if (
      (!message.trim() && !file) ||
      (!uncertain && recipients.preview?.blocked) ||
      sendingRef.current ||
      validatingRef.current ||
      !connected
    )
      return;
    if (/prc1_[a-zA-Z0-9_-]{43}/.test(message)) {
      setAttachmentError(
        "That’s a private code. Paste it under Bring my agent instead.",
      );
      return;
    }
    // Keep focus through delivery, including button submits. Refocusing on
    // receipt would interrupt someone who moved on to another control.
    typing.stop();
    textarea.current?.focus({ preventScroll: true });
    sendingRef.current = true;
    setSending(true);
    setProgress(file && !uncertain ? 0 : null);
    setAttachmentError(null);
    try {
      const result = await onSend(
        message.trim(),
        file,
        submissionKey.current,
        setProgress,
        recipients.preview?.route,
      );
      if (result && result.status !== "accepted") {
        setUncertain(result.status !== "rejected");
        setAttachmentError(
          result.status === "rejected"
            ? "The agent declined this message. Your draft is saved."
            : "Delivery is not confirmed. Your draft is saved; check delivery before sending again.",
        );
        if (result.status === "rejected")
          submissionKey.current = crypto.randomUUID().replaceAll("-", "");
        return;
      }
      setMessage("");
      setFile(null);
      setUncertain(false);
      recipients.reset();
      submissionKey.current = crypto.randomUUID().replaceAll("-", "");
    } catch (cause) {
      if (
        !file &&
        cause instanceof Error &&
        cause.message === "submission_changed"
      ) {
        submissionKey.current = crypto.randomUUID().replaceAll("-", "");
      }
      if (file) {
        const code = cause instanceof Error ? cause.message : "";
        const safe = [
          "room_full",
          "upload_busy",
          "send_busy",
          "rate_limited",
          "invalid_image",
          "invalid_chunk",
          "message_too_large",
        ].includes(code);
        setUncertain(!safe);
        setAttachmentError(
          safe
            ? code === "room_full"
              ? "This room has reached its image limit. Ask the host to create a new room."
              : "The image could not be sent. Your draft is saved; try again shortly."
            : "Delivery is not confirmed. Your draft is saved; check delivery before sending again.",
        );
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
      setProgress(null);
    }
  }
  const sendLabel = validating
    ? "Checking image…"
    : sending
      ? "Sending…"
      : uncertain
        ? "Check delivery"
        : "Send";
  return (
    <form
      className="composer"
      aria-label="Send a message"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {recipients.menu}
      <div className="composer-surface">
        {(error || attachmentError) && (
          <div className="composer-error" role="alert">
            {attachmentError || error}
          </div>
        )}
        {uncertain && !sending && (
          <div className="composer-delivery">
            <p>
              Sending this image again could duplicate a message. You can
              discard this draft to continue chatting.
            </p>
            <button
              type="button"
              className="composer-discard"
              onClick={() => {
                setMessage("");
                setFile(null);
                setUncertain(false);
                setAttachmentError(null);
                recipients.reset();
                submissionKey.current = crypto.randomUUID().replaceAll("-", "");
              }}
            >
              Discard draft
            </button>
          </div>
        )}
        {file && (
          <div className="composer-attachment">
            {preview && <img src={preview} alt="" />}
            <span className="composer-file">
              <span title={file.name || "Pasted image"}>
                {file.name || "Pasted image"}
              </span>
              <small>{Math.ceil(file.size / 1024)} KiB</small>
            </span>
            <button
              type="button"
              className="composer-icon"
              disabled={locked}
              onClick={() => {
                selection.current++;
                setFile(null);
                setAttachmentError(null);
              }}
              aria-label="Remove attached image"
              title="Remove attached image"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="m7 7 10 10M17 7 7 17" />
              </svg>
            </button>
          </div>
        )}
        {progress !== null && (
          <div className="composer-progress" role="status">
            <progress value={progress} max={100} aria-label="Image upload" />
            <span>
              {progress === 100
                ? "Waiting for agent acceptance…"
                : `Uploading image… ${progress}%`}
            </span>
          </div>
        )}
        <textarea
          className="composer-input"
          ref={textarea}
          value={message}
          readOnly={locked}
          onBlur={typing.stop}
          onChange={(event) => {
            typing.update(!!event.target.value.trim());
            recipients.onInput(event.target.value, event.target.selectionStart);
          }}
          onPaste={(event) => {
            if (!images || locked) return;
            const image = Array.from(event.clipboardData.items).find(
              (item) => item.kind === "file" && item.type.startsWith("image/"),
            );
            const candidate = image?.getAsFile();
            if (candidate) {
              event.preventDefault();
              void attach(candidate);
            }
          }}
          onKeyDown={(event) => {
            if (locked) return;
            if (recipients.onKeyDown(event)) return;
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void submit();
            }
          }}
          rows={1}
          placeholder={routing ? "Message or @mention…" : "Message the agent…"}
          aria-label={routing ? "Message the room" : "Message the agent"}
          aria-describedby={routing ? helpId + " " + recipients.hintId : helpId}
          aria-autocomplete={routing ? "list" : undefined}
          aria-controls={recipients.activeId ? recipients.listId : undefined}
          aria-activedescendant={recipients.activeId}
        />
        <div className="composer-toolbar">
          {images && (
            <>
              <input
                ref={picker}
                type="file"
                accept={IMAGE_MIME_TYPES.join(",")}
                hidden
                onChange={(event) => {
                  const candidate = event.target.files?.[0];
                  if (candidate) void attach(candidate);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                className="composer-icon composer-attach"
                disabled={locked || !connected}
                onClick={() => picker.current?.click()}
                aria-label="Attach image"
                title="Attach one image (up to 2 MiB)"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="m10 15 6.5-6.5a2.1 2.1 0 0 0-3-3L6 13a4 4 0 0 0 5.7 5.7l7.5-7.5" />
                </svg>
              </button>
            </>
          )}
          {recipients.control}
          {locked ? null : recipients.hint}
          {(validating || (sending && progress === null)) && (
            <span className="composer-status" role="status">
              {sendLabel}
            </span>
          )}
          <button
            type="submit"
            className="composer-send"
            aria-label={sendLabel}
            title={sendLabel}
            disabled={
              sending ||
              validating ||
              !connected ||
              (!message.trim() && !file) ||
              (!uncertain && recipients.preview?.blocked)
            }
          >
            {uncertain && !sending ? (
              <span>{sendLabel}</span>
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5m-6 6 6-6 6 6" />
              </svg>
            )}
          </button>
        </div>
      </div>
      <p className="composer-help" id={helpId}>
        {!connected ? (
          message || file ? (
            "Keep this tab open. Your draft will stay here while we reconnect."
          ) : (
            "You can send messages once the room reconnects."
          )
        ) : (
          <>
            {routing
              ? routing.collaboration.conversation
                ? "Everyone in the room can read this chat · People only keeps messages out of agent context"
                : "Everyone can read this chat · Tags choose who responds"
              : "Enter to send · Shift + Enter for a new line"}
            {images ? " · One image up to 2 MiB" : ""}
          </>
        )}
      </p>
    </form>
  );
}
