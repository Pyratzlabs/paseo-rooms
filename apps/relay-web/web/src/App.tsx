import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  api,
  roomSocket,
  type RoomInfo,
  type RoomParticipant,
  type RoomQuestion,
  type RoomQuestionAnswer,
  type StreamEvent,
} from "./api";
import {
  appendLiveItem,
  isRoomQuestion,
  projectStream,
  projectTimeline,
  type DisplayItem,
} from "./timeline";
import { Timeline } from "./components/Timeline";
import { useOwnerReminders, useRoomAlerts } from "./use-room-alerts";
import { RoomNoticeBanner } from "./components/RoomNotice";
import { CatchUpBar, CatchUpDialog } from "./components/RoomCatchUp";
import {
  roomHighlights,
  type CatchUpScope,
  type Source,
} from "./room-catch-up";
import { InlineAgents, useRoomControls } from "./inline-agent";
import { Composer } from "./components/Composer";
import { useChatBriefAgent } from "./chat-brief-agent";
import { NameGate } from "./components/NameGate";
import { Participants } from "./components/Participants";
import { RoomNavigation } from "./components/RoomNavigation";
import { NavigationIcon } from "./components/NavigationIcon";
import type { RoomAgentCollaboration } from "../../shared/room-agents";
import { AgentDirectory } from "./components/AgentDirectory";
import { AgentConversation } from "./components/RoomAgents";
import { useAgentContext } from "./agent-context";
import { LeaveWithContext } from "./components/GuestContext";
import { RoomHeader } from "./components/RoomHeader";
import { HostApprovals } from "./components/HostApprovals";
import type { HostRequest } from "../../shared/host-approvals";
import { RoomMark } from "./components/RoomMark";
import { RoomImageCache } from "./image-cache";
import {
  configuredRelayTarget,
  requiresCustomRelayConfirmation,
} from "./relay-origin";
import { shouldFollowTimeline } from "./scroll";
import {
  connectSecureRoom,
  secureInviteFromLocation,
  type SecureEvent,
  type ParticipantControls,
} from "./secure-room-client";
import {
  persistSecureRoomIdentity,
  queueRoomDeparture,
  queueAgentRemoval,
  forgetRoomIdentity,
  readSecureRoomIdentity,
  scrubHostTicket,
  type RoomExitReason,
} from "./secure-invite";

import { tokenFromPath } from "./room-path";
import {
  roomRecipients,
  type MessageRoute,
  type Recipient,
} from "./recipients";

const SECURE_WELCOME_TIMEOUT_MS = 20_000;

const messageErrors: Record<string, string> = {
  rate_limited:
    "Message limit reached. Your draft is saved. Try again in a minute.",
  message_too_large: "Shorten your message to send it.",
  agent_unavailable: "That agent is unavailable. Choose another recipient.",
  invalid_recipient: "A recipient has left. Check the names and try again.",
  agent_paused: "That agent is paused. Choose another recipient.",
  agent_busy:
    "An agent is already answering. Wait for its reply or choose another recipient.",
  invalid_question: "Check the message length and recipients, then try again.",
  submission_changed:
    "Check the chat for your previous message before sending this draft.",
};

function isParticipant(value: unknown): value is RoomParticipant {
  if (typeof value !== "object" || value === null) return false;
  const participant = value as Partial<RoomParticipant>;
  return (
    typeof participant.id === "string" &&
    typeof participant.name === "string" &&
    (participant.role === "host" || participant.role === "collaborator")
  );
}

export default function App() {
  const token = tokenFromPath(location.pathname, import.meta.env.BASE_URL);
  const [identity, setIdentity] = useState(() => readSecureRoomIdentity(token));
  const [savedAgents, setSavedAgents] = useState(0);
  const [autoRecap, setAutoRecap] = useState(false);
  const finishLeave = useCallback(
    (exitReason: RoomExitReason = "left", hasGuest = false) => {
      if (token) forgetRoomIdentity(token, exitReason);
      setAutoRecap(hasGuest);
      setIdentity({
        invite: null,
        name: null,
        missingInvite: false,
        left: true,
        exitReason,
      });
    },
    [token],
  );
  useEffect(() => {
    function openPastedInvitation() {
      if (secureInviteFromLocation(token)) location.reload();
    }
    window.addEventListener("hashchange", openPastedInvitation);
    return () => window.removeEventListener("hashchange", openPastedInvitation);
  }, [token]);
  if (identity.left)
    return (
      <main className="room-error">
        <RoomMark />
        {identity.exitReason === "revoked" ? (
          <>
            <h1>The host ended this room</h1>
            {autoRecap && (
              <p>
                Connected agents try to save the discussion automatically.
                Continue in your original chat. Offline agents may miss this
                update.
              </p>
            )}
            <p>
              This invitation is no longer active. Ask the host for a new link.
            </p>
          </>
        ) : identity.exitReason === "forgotten" ? (
          <>
            <h1>Invitation cleared</h1>
            <p>
              The host couldn’t confirm your departure. If the room is still
              active, disconnect your agents in their apps or ask the host to
              remove them.
            </p>
          </>
        ) : (
          <>
            <h1>You’ve left the room</h1>
            {savedAgents > 0 && (
              <p>
                Context saved for {savedAgents}{" "}
                {savedAgents === 1 ? "agent" : "agents"}. Continue with your
                next prompt in{" "}
                {savedAgents === 1 ? "the original chat" : "each original chat"}
                .
              </p>
            )}
            <p>Open the original invitation if you want to join again.</p>
          </>
        )}
      </main>
    );
  return (
    <JoinedRoom
      identity={identity}
      token={token}
      finishLeave={finishLeave}
      onContextSaved={setSavedAgents}
    />
  );
}

function JoinedRoom({
  identity,
  token,
  finishLeave,
  onContextSaved,
}: {
  identity: ReturnType<typeof readSecureRoomIdentity>;
  token: string | null;
  finishLeave: (reason?: RoomExitReason, hasGuest?: boolean) => void;
  onContextSaved: (count: number) => void;
}) {
  const drawer = useRef<HTMLDialogElement>(null);
  const alerts = useRoomAlerts(token);
  const { attention, welcome: welcomeAlerts, returned, setReturned } = alerts;
  const briefAgent = useChatBriefAgent();
  const [participant, setParticipant] = useState<ParticipantControls>();
  const briefQuestionId = briefAgent.pendingQuestion?.id;
  const dismiss = alerts.dismiss;
  useEffect(() => {
    if (!briefQuestionId) return;
    attention.briefQuestion(briefQuestionId);
    return () => dismiss("brief:" + briefQuestionId);
  }, [briefQuestionId, attention, dismiss]);
  const resumeSecret = useRef(identity.participantSecret);
  const hostTicket = useRef(identity.hostTicket);
  const [hostRequests, setHostRequests] = useState<HostRequest[]>();
  const [leaving, setLeaving] = useState(identity.leaving === true);
  const [offerSave, setOfferSave] = useState(false);
  const controls = useRoomControls(
    token && participant ? token + "." + participant.id : "",
  );
  const departureRequested = useRef(leaving);
  const clearRoomControls = controls.clear;
  useEffect(() => {
    if (leaving) clearRoomControls();
  }, [leaving, clearRoomControls]);
  const [removing, setRemoving] = useState<string | null>(
    identity.pendingRemoval ?? null,
  );
  const [removeError, setRemoveError] = useState<string | null>(null);
  const secureInvite = useRef(identity.invite);
  const secureSession = useRef<Awaited<
    ReturnType<typeof connectSecureRoom>
  > | null>(null);
  const [customRelayConfirmed, setCustomRelayConfirmed] = useState(
    () =>
      !requiresCustomRelayConfirmation(
        secureInvite.current?.relayOrigin,
        configuredRelayTarget(),
      ),
  );
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [questions, setQuestions] = useState<RoomQuestion[]>([]);
  const [participants, setParticipants] = useState<RoomParticipant[]>([
    { id: "host", name: "Host", role: "host" },
  ]);
  const [name, setName] = useState<string | null>(identity.name);
  const selfId = room?.hostName && hostRequests ? "host" : participant?.id;
  const [state, setState] = useState<"connecting" | "live" | "reconnecting">(
    "connecting",
  );
  const [collaboration, setCollaboration] = useState<RoomAgentCollaboration>();
  const [recap, setRecap] = useState<CatchUpScope>();
  const [missed, setMissed] = useState<{
    since: CatchUpScope;
    count: number;
  }>();
  useEffect(() => {
    if (!returned || !collaboration || state !== "live") return;
    setReturned(undefined);
    if (returned !== "recent" && returned.member !== participant?.id) {
      setMissed(undefined);
      return;
    }
    // Summarize on return or on demand, never for every streaming token.
    const updates = roomHighlights(
      items,
      collaboration,
      questions,
      returned === "recent" ? undefined : returned,
    );
    const count = Object.values(updates).reduce(
      (n, group) => n + group.length,
      0,
    );
    if (count) setMissed({ since: returned, count });
  }, [
    returned,
    collaboration,
    state,
    participant,
    items,
    questions,
    setReturned,
  ]);
  useOwnerReminders(
    state === "live" ? collaboration : undefined,
    briefQuestionId,
    attention,
    dismiss,
  );
  const [showAgents, setShowAgents] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [mention, setMention] =
    useState<Pick<Recipient, "id" | "kind" | "name">>();
  const [working, setWorking] = useState(false);
  const [imageSupport, setImageSupport] = useState(false);
  const [imageCache, setImageCache] = useState<RoomImageCache | null>(null);
  const cacheRef = useRef<RoomImageCache | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fatal, setFatal] = useState(false);
  const [answering, setAnswering] = useState<string | null>(null);
  const streamPosition = useRef(0);
  const continueAssistant = useRef(false);
  const timeline = useRef<HTMLElement>(null);
  const followTimeline = useRef(true);
  const initiallyScrolled = useRef(false);

  useEffect(() => {
    if (hostTicket.current) {
      try {
        scrubHostTicket();
      } catch {
        hostTicket.current = undefined;
      }
    }
    if (secureInvite.current) persistSecureRoomIdentity(secureInvite.current);
  }, []);

  const scrollToLatest = useCallback((force = false) => {
    if (force) followTimeline.current = true;
    window.requestAnimationFrame(() => {
      const element = timeline.current;
      if (!element || (!force && !followTimeline.current)) return;
      element.scrollTop = element.scrollHeight;
      initiallyScrolled.current = true;
    });
  }, []);

  const applyLiveFrame = useCallback(
    (frame: SecureEvent) => {
      if (frame.type === "host_approvals") {
        setHostRequests(frame.requests);
        return;
      }
      if (frame.type === "collaboration") {
        attention.agents(frame.collaboration, false);
        setCollaboration(frame.collaboration);
        // The live recipient preview now reflects the host’s latest availability.
        setError((current) =>
          current === messageErrors.agent_busy ? null : current,
        );
        return;
      }
      if (frame.type === "presence" && Array.isArray(frame.participants)) {
        attention.participants(frame.participants.filter(isParticipant));
        setParticipants(frame.participants.filter(isParticipant));
        return;
      }
      if (frame.type !== "stream" || !frame.event) return;
      const event = frame.event;
      if (event.type === "turn_started") {
        setWorking(true);
        continueAssistant.current = false;
      }
      if (
        ["turn_completed", "turn_canceled", "turn_failed"].includes(event.type)
      ) {
        setWorking(false);
        continueAssistant.current = false;
      }
      if (event.type === "permission_requested") {
        const question = event.request;
        if (
          (event.kind !== undefined && event.kind !== "question") ||
          !isRoomQuestion(question)
        )
          return;
        setQuestions((current) =>
          current.some((item) => item.id === question.id)
            ? current
            : [...current, question],
        );
      }
      if (event.type === "permission_resolved" && event.requestId)
        setQuestions((current) =>
          current.filter((question) => question.id !== event.requestId),
        );
      const projected = projectStream(
        event,
        streamPosition.current++,
        frame.timestamp,
      );
      attention.stream(event, projected, frame.timestamp);
      if (projected) {
        const extend = continueAssistant.current;
        setItems((current) => appendLiveItem(current, projected, extend));
        continueAssistant.current = projected.kind === "assistant";
      } else if (event.type !== "turn_started") {
        continueAssistant.current = false;
      }
    },
    [attention],
  );

  useLayoutEffect(() => {
    if (
      !name ||
      (items.length === 0 &&
        questions.length === 0 &&
        !collaboration?.threads?.length &&
        !collaboration?.exchanges.length &&
        !working)
    )
      return;
    if (!initiallyScrolled.current || followTimeline.current) scrollToLatest();
  }, [
    items,
    name,
    questions,
    scrollToLatest,
    working,
    collaboration?.threads,
    collaboration?.exchanges,
    controls.agents,
    showAgents,
  ]);

  const sync = useCallback(async () => {
    if (!token) return;
    if (secureInvite.current) return;
    const [nextRoom, entries] = await Promise.all([
      api.room(token),
      api.history(token),
    ]);
    setRoom(nextRoom);
    setQuestions(nextRoom.questions?.filter(isRoomQuestion) ?? []);
    setItems(projectTimeline(entries));
    setWorking(nextRoom.agent?.status === "running");
    continueAssistant.current = false;
  }, [token]);

  useEffect(() => {
    if (identity.missingInvite) return;
    if (!token) {
      setFatal(true);
      return;
    }
    if (!customRelayConfirmed) return;
    attention.name = name ?? "";
    let disposed = false;
    let socket: WebSocket | null = null;
    let activeAttempt: AbortController | null = null;
    let retryDelay = 1000;
    let reconnectTimer: number | undefined;
    let welcomeTimer: number | undefined;
    const retryConnection = () => {
      setState("reconnecting");
      setCollaboration(
        (old) =>
          old && {
            ...old,
            exchanges: old.exchanges.map((entry) =>
              entry.activity ? { ...entry, activity: undefined } : entry,
            ),
          },
      );
      setWorking(false);
      setParticipants((people) =>
        people.map((p) => (p.typing ? { ...p, typing: false } : p)),
      );
      reconnectTimer = window.setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 15_000);
    };
    const connect = () => {
      if (disposed || !name) return;
      if (secureInvite.current) {
        const invite = secureInvite.current;
        let owned: RoomAgentCollaboration["ownedAgents"];
        const attempt = new AbortController();
        activeAttempt = attempt;
        const isCurrent = () => !disposed && activeAttempt === attempt;
        const reconnectSecure = () => {
          if (!isCurrent()) return;
          activeAttempt = null;
          attempt.abort();
          window.clearTimeout(welcomeTimer);
          secureSession.current = null;
          cacheRef.current?.close();
          cacheRef.current = null;
          setImageCache(null);
          retryConnection();
        };
        welcomeTimer = window.setTimeout(
          reconnectSecure,
          SECURE_WELCOME_TIMEOUT_MS,
        );
        void connectSecureRoom(
          invite,
          name,
          {
            onWelcome(welcome) {
              if (!isCurrent()) return;
              window.clearTimeout(welcomeTimer);
              resumeSecret.current = welcome.participant?.secret;
              setParticipant(welcome.participant);
              setHostRequests(welcome.hostApprovals);
              // The private host shares the native host's roster entry.
              // Keep the browser membership id for owned agents and replies.
              attention.presenceId =
                welcome.room.hostName && welcome.hostApprovals
                  ? "host"
                  : welcome.participant?.id;
              attention.name =
                welcome.participants.find((p) => p.id === attention.presenceId)
                  ?.name ?? name;
              persistSecureRoomIdentity(
                invite,
                attention.name,
                resumeSecret.current,
              );
              retryDelay = 1000;
              setState("live");
              if (departureRequested.current) {
                if (!welcome.participant) finishLeave();
                return;
              }
              setRoom(welcome.room);
              welcomeAlerts(welcome.participant?.id, welcome.room.createdAt);
              attention.participants(
                welcome.participants.filter(isParticipant),
              );
              attention.history(welcome.history);
              streamPosition.current = welcome.history.length;
              if (welcome.collaboration) {
                attention.agents(welcome.collaboration, true);
                setError((current) =>
                  current === messageErrors.agent_busy ? null : current,
                );
              }
              const pendingQuestions =
                welcome.room.questions?.filter(isRoomQuestion) ?? [];
              pendingQuestions.forEach((q) => attention.question(q));
              setCollaboration(welcome.collaboration);
              owned = welcome.collaboration?.ownedAgents;
              setQuestions(pendingQuestions);
              setParticipants(welcome.participants.filter(isParticipant));
              setItems(projectTimeline(welcome.history));
              setWorking(welcome.working);
              setImageSupport(welcome.images);
              continueAssistant.current = false;
            },
            onEvent(frame) {
              if (!isCurrent()) return;
              if (frame.type === "collaboration")
                owned = frame.collaboration.ownedAgents;
              if (frame.type === "room_revoked") {
                activeAttempt = null;
                window.clearTimeout(welcomeTimer);
                finishLeave(
                  "revoked",
                  owned?.some((agent) => agent.canSaveContext),
                );
              } else if (frame.type === "participant_left") finishLeave();
              else if (!departureRequested.current) applyLiveFrame(frame);
            },
            onClose: reconnectSecure,
            onError: reconnectSecure,
          },
          attempt.signal,
          resumeSecret.current,
          hostTicket.current,
        )
          .then((session) => {
            if (!isCurrent()) {
              session.close();
              return;
            }
            secureSession.current = session;
            cacheRef.current?.close();
            cacheRef.current = new RoomImageCache(session);
            setImageCache(cacheRef.current);
          })
          .catch(reconnectSecure);
        return;
      }
      socket = roomSocket(token);
      socket.onopen = () => {
        retryDelay = 1000;
        setState("live");
        socket?.send(JSON.stringify({ type: "hello", name }));
        void sync().catch(() => !disposed && setFatal(true));
      };
      socket.onmessage = (message) => {
        try {
          const frame = JSON.parse(message.data) as {
            type?: string;
            event?: StreamEvent;
            participants?: unknown[];
          };

          if (frame.type === "presence" && Array.isArray(frame.participants)) {
            applyLiveFrame({
              type: "presence",
              participants: frame.participants.filter(isParticipant),
            });
            return;
          }
          if (frame.type === "stream" && frame.event)
            applyLiveFrame({ type: "stream", event: frame.event });
        } catch {
          setError("Received an unreadable live update.");
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        retryConnection();
      };
      socket.onerror = () => socket?.close();
    };
    void sync()
      .then(connect)
      .catch(() => !disposed && setFatal(true));
    return () => {
      disposed = true;
      activeAttempt?.abort();
      socket?.close();
      secureSession.current?.close();
      secureSession.current = null;
      cacheRef.current?.close();
      cacheRef.current = null;
      window.clearTimeout(reconnectTimer);
      window.clearTimeout(welcomeTimer);
    };
  }, [
    applyLiveFrame,
    attention,
    welcomeAlerts,
    customRelayConfirmed,
    identity.missingInvite,
    finishLeave,
    name,
    sync,
    token,
  ]);

  const sendTyping = useCallback((typing: boolean) => {
    secureSession.current?.sendTyping?.(typing);
  }, []);
  const readySession =
    state === "live" && imageCache ? secureSession.current : null;
  const contextTargets = useAgentContext(
    collaboration,
    readySession,
    removing,
    room?.label,
  );
  const stopDiscussion = readySession
    ? (id: string) => attention.stop(id, readySession.stopDiscussion)
    : undefined;
  useEffect(() => {
    if (!leaving || !readySession || !participant) return;
    let active = true;
    void readySession.leaveRoom().then(
      () => {
        if (active) finishLeave();
      },
      () => {
        // A lost receipt may mean the host already removed us. Reconnect with
        // the same identity to confirm departure, including after a page reload.
        if (active) readySession.close();
      },
    );
    return () => {
      active = false;
    };
  }, [leaving, readySession, participant, finishLeave]);

  function leave(newSaves = 0) {
    if (departureRequested.current) return;
    departureRequested.current = true;
    onContextSaved(
      newSaves + contextTargets.filter((target) => target.saved).length,
    );
    briefAgent.disconnect();
    if (!resumeSecret.current || !token) {
      finishLeave();
      return;
    }
    queueRoomDeparture(token);
    setLeaving(true);
  }

  const availableOwnedAgents = collaboration?.ownedAgents;
  const stillOwnsRemoval = availableOwnedAgents?.some((a) => a.id === removing);
  useEffect(() => {
    if (!removing || leaving || !readySession || !room || !token) return;
    const finish = () => {
      queueAgentRemoval(token);
      setRemoving(null);
    };
    if (!stillOwnsRemoval) {
      finish();
      return;
    }
    let active = true;
    void readySession.removeMyAgent(removing).then(
      () => {
        if (active) finish();
      },
      (cause) => {
        if (!active) return;
        if (
          cause instanceof Error &&
          ["connection_closed", "request_timeout"].includes(cause.message)
        ) {
          readySession.close();
        } else {
          finish();
          setRemoveError(
            "Removal could not be confirmed. Check your agents and try again.",
          );
        }
      },
    );
    return () => {
      active = false;
    };
  }, [removing, stillOwnsRemoval, leaving, readySession, room, token]);

  function removeAgent(id: string) {
    if (!token || removing || departureRequested.current) return;
    queueAgentRemoval(token, id);
    setRemoveError(null);
    setRemoving(id);
  }

  async function send(
    message: string,
    file: File | null,
    key: string,
    progress: (value: number) => void,
    route?: MessageRoute,
  ) {
    if (!name) return;
    if (!token) return;
    setError(null);
    try {
      if (secureInvite.current) {
        const session = secureSession.current;
        if (!session) throw new Error("secure room is not ready");
        if (file)
          return await session.sendImageMessage(message, file, key, progress);
        if (route) await session.sendRoomMessage(message, route, key);
        else await session.sendMessage(message);
      } else {
        await api.message(token, message, name);
      }
      scrollToLatest(true);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "";
      setError(
        code === "429"
          ? messageErrors.rate_limited
          : Object.hasOwn(messageErrors, code)
            ? messageErrors[code]
            : "Delivery couldn’t be confirmed. Check the chat before retrying.",
      );
      throw cause;
    }
  }

  async function answer(question: RoomQuestion, actionId: string) {
    if (!token) return;
    setAnswering(question.id);
    setError(null);
    try {
      if (secureInvite.current) {
        const session = secureSession.current;
        if (!session) throw new Error("secure room is not ready");
        if (!(await session.answer(question.id, actionId))) return;
      } else {
        await api.answer(token, question.id, actionId);
      }
      scrollToLatest(true);
      setQuestions((current) =>
        current.filter((value) => value.id !== question.id),
      );
    } catch {
      setError("That choice could not be sent. Please try again.");
    } finally {
      setAnswering(null);
    }
  }

  async function answerPrompts(
    question: RoomQuestion,
    answers: RoomQuestionAnswer[],
  ) {
    if (!token) return;
    setAnswering(question.id);
    setError(null);
    try {
      if (secureInvite.current) {
        const session = secureSession.current;
        if (!session) throw new Error("secure room is not ready");
        if (!(await session.answerPrompts(question.id, answers))) return;
      } else {
        await api.answerPrompts(token, question.id, answers);
      }
      scrollToLatest(true);
      setQuestions((current) =>
        current.filter((value) => value.id !== question.id),
      );
    } catch {
      setError("Those answers could not be sent. Please try again.");
    } finally {
      setAnswering(null);
    }
  }

  if (leaving)
    return (
      <main className="room-error" aria-live="polite">
        <RoomMark />
        <h1>{state === "live" ? "Leaving the room…" : "Departure queued"}</h1>
        <p>
          {state === "live"
            ? "Removing you and your connected agents."
            : "The host is offline. Leave this tab open and we’ll remove you and your agents when the host reconnects."}
        </p>
        {state === "reconnecting" && (
          <details className="offline-exit">
            <summary>Has the host already ended the room?</summary>
            <p>
              Clearing this invitation stops retries. If the room is still
              active, your agents may stay connected until you or the host
              remove them.
            </p>
            <button type="button" onClick={() => finishLeave("forgotten")}>
              Clear invitation from this tab
            </button>
          </details>
        )}
      </main>
    );
  if (identity.agentOnly)
    return (
      <main className="room-error">
        <RoomMark />
        <h1>This invitation is for your agent</h1>
        <p>
          Paste it into your agent’s connection panel. To enter as a person,
          open the room invitation from the host.
        </p>
      </main>
    );
  if (identity.missingInvite)
    return (
      <main className="room-error">
        <RoomMark />
        <h1>Open the full invitation</h1>
        <p>
          Copy the original link from Share session in Paseo, or ask the host to
          send it again.
        </p>
      </main>
    );
  if (fatal)
    return (
      <main className="room-error">
        <RoomMark />
        <h1>Invalid or expired share link</h1>
        <p>Ask the host for a new link.</p>
      </main>
    );
  if (!customRelayConfirmed && secureInvite.current?.relayOrigin)
    return (
      <main className="room-error relay-confirmation">
        <RoomMark />
        <h1>Connect to a custom relay?</h1>
        <p>
          This link requests a relay other than the one configured for this
          client.
        </p>
        <code>{secureInvite.current.relayOrigin}</code>
        <p>Only continue if you trust the person who shared this link.</p>
        <button type="button" onClick={() => setCustomRelayConfirmed(true)}>
          Connect to this relay
        </button>
      </main>
    );
  if (!name)
    return (
      <div className="app onboarding-app">
        <RoomHeader title={room?.label || "Shared session invitation"} />
        <NameGate onContinue={setName} />
      </div>
    );
  function mentionPerson(person: RoomParticipant) {
    drawer.current?.close();
    setShowAgents(false);
    setMention({ name: person.name, id: person.id, kind: "person" });
  }
  const alert = alerts.notices.at(-1);
  const inChat =
    alert?.destination === "exchange" &&
    collaboration?.routing &&
    collaboration.exchanges.some(
      (x) =>
        x.id === alert.itemId &&
        (!x.discussionId ||
          collaboration.threads?.some(
            (t) => t.conversation && t.id === x.discussionId,
          )),
    );
  const target = !alert
    ? ""
    : alert.destination === "message"
      ? `[data-message-index="${items.findIndex((i) => i.id === alert.itemId)}"]`
      : alert.destination === "thread"
        ? `[data-thread-id="${CSS.escape(alert.itemId)}"]`
        : alert.destination === "reply"
          ? `[data-thread-reply="${CSS.escape(alert.itemId)}"]`
          : alert.destination === "question"
            ? `[data-question-id="${CSS.escape(alert.itemId)}"]`
            : alert.destination === "brief"
              ? `[data-brief-question-id="${CSS.escape(alert.itemId)}"]`
              : inChat
                ? `[data-chat-exchange-id="${CSS.escape(alert.itemId)}"]`
                : `[data-exchange-id="${CSS.escape(alert.itemId)}"]`;
  const noticeInAgents =
    (alert?.destination === "exchange" && !inChat) ||
    alert?.destination === "brief";
  function showNotice() {
    if (!alert) return;
    setShowAgents(noticeInAgents);
    if (alert.destination === "brief") setRecipient("");
    if (noticeInAgents && alert.agentId) setRecipient(alert.agentId);
    alerts.dismiss(alert.key);
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(target);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "center" });
    });
  }
  function jumpToHighlight(source: Source) {
    setRecap(undefined);
    setShowAgents(false);
    followTimeline.current = false;
    requestAnimationFrame(() => {
      const row = timeline.current?.querySelector<HTMLElement>(
        `[data-${source.attribute}="${CSS.escape(source.id)}"]`,
      );
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "center" });
    });
  }
  const catchUp = collaboration && (
    <button
      type="button"
      className="agent-link catch-up-action"
      title="Catch up"
      aria-haspopup="dialog"
      onClick={() => {
        drawer.current?.close();
        setRecap("recent");
        setMissed(undefined);
      }}
    >
      <NavigationIcon name="history" />
      <span>Catch up</span>
    </button>
  );
  const alertSettings =
    alerts.permission === "denied" ? (
      <details className="alert-help">
        <summary title="Desktop alerts blocked">
          <NavigationIcon name="alerts" />
          <span>Desktop alerts blocked</span>
        </summary>
        <p>
          Mentions and replies still appear here and on this tab. For desktop
          alerts, allow notifications for this site in a regular browser window.
        </p>
      </details>
    ) : (
      alerts.permission !== undefined && (
        <button
          className="room-alert-setting"
          title={alerts.enabled ? "Desktop alerts on" : "Enable desktop alerts"}
          type="button"
          aria-pressed={alerts.enabled}
          onClick={() => void alerts.toggleDesktop()}
        >
          <NavigationIcon name="alerts" />
          <span>
            {alerts.enabled ? "Desktop alerts on" : "Enable desktop alerts"}
          </span>
        </button>
      )
    );
  const directory = collaboration ? (
    <AgentDirectory
      working={working && state === "live"}
      exchanges={collaboration.exchanges}
      agents={collaboration.agents}
      owned={collaboration.ownedAgents ?? []}
      contextTargets={contextTargets}
      paused={collaboration.paused}
      pause={
        collaboration.routing
          ? async (id, paused) => {
              if (!readySession) throw new Error("connection_closed");
              await readySession.pauseMyAgent(id, paused);
            }
          : undefined
      }
      remove={removeAgent}
      removing={removing}
      online={Boolean(readySession)}
      removeError={removeError}
      open={(id) => {
        drawer.current?.close();
        if (id && collaboration.routing) {
          const agent =
            id === "host-agent"
              ? { name: "Host agent" }
              : collaboration.agents.find((a) => a.id === id);
          if (agent) {
            setShowAgents(false);
            setMention({ id, name: agent.name, kind: "agent" });
          }
          return;
        }
        setRecipient(id ?? "");
        setShowAgents(true);
      }}
    />
  ) : null;
  const shouldOfferSave = contextTargets.some(
    (target) => target.supported && !target.saved,
  );
  const exitControl = (
    <div className="room-exit-control">
      <button
        type="button"
        className="room-exit-button"
        aria-haspopup={shouldOfferSave ? "dialog" : undefined}
        title={
          collaboration?.ownedAgents?.length
            ? "Leave room with your agents"
            : "Leave room"
        }
        onClick={(event) => {
          if (shouldOfferSave) {
            if (drawer.current?.open) drawer.current.close();
            else event.currentTarget.focus({ preventScroll: true });
            setOfferSave(true);
          } else leave();
        }}
      >
        <NavigationIcon name="leave" />
        <span>Leave room</span>
      </button>
      {Boolean(collaboration?.ownedAgents?.length) && (
        <small>
          Your agents will leave with you.
          {contextTargets.some((target) => target.canAutoSave) &&
            " Connected agents can save context automatically when the host ends the room."}
        </small>
      )}
      {collaboration && !participant && state === "live" && (
        <small>On this older host, disconnect your agent in its app.</small>
      )}
    </div>
  );
  const agentView = Boolean(
    showAgents && collaboration && secureInvite.current,
  );
  const liveText =
    state === "live"
      ? "Live"
      : state === "reconnecting"
        ? "Reconnecting…"
        : "Connecting…";
  return (
    <InlineAgents.Provider value={controls}>
      <div className="app live-room">
        <RoomHeader
          title={room?.label || "Shared session"}
          description={room?.description}
          navigation={
            <RoomNavigation drawer={drawer}>
              <Participants
                participants={participants}
                selfId={selfId}
                onMention={mentionPerson}
              />
              {directory}
              <div className="sidebar-actions">
                {catchUp}
                {alertSettings}
                {exitControl}
              </div>
            </RoomNavigation>
          }
          notice={
            <>
              {identity.hostTicket && readySession && (
                <HostApprovals
                  requests={hostRequests}
                  decide={readySession.decideAgent}
                />
              )}
              {alert && (
                <RoomNoticeBanner
                  notice={alert}
                  selector={target}
                  inView={agentView === noticeInAgents}
                  count={alerts.notices.length}
                  dismiss={alerts.dismiss}
                  view={showNotice}
                />
              )}
            </>
          }
        >
          <span
            className={`connection-status ${state}`}
            aria-live="polite"
            title={liveText}
          >
            <i className="dot" aria-hidden="true" />
            <span className="connection-status-text">
              {identity.hostTicket && hostRequests && state === "live"
                ? "Host · Live"
                : liveText}
            </span>
          </span>
        </RoomHeader>
        {offerSave && (
          <LeaveWithContext
            targets={contextTargets}
            leave={leave}
            cancel={() => setOfferSave(false)}
          />
        )}
        <div className="room-body">
          {agentView && collaboration && secureInvite.current && (
            <AgentConversation
              roomName={room?.label || "Shared session"}
              data={collaboration}
              invite={{
                ...secureInvite.current,
                ownerKey: collaboration.agentKey ?? participant?.agentKey,
              }}
              participantName={
                participants.find((p) => p.id === selfId)?.name ?? name
              }
              briefAgent={briefAgent}
              selected={recipient}
              onSelect={setRecipient}
              onAsked={(id) => attention.requested(id)}
              session={secureSession.current}
              stop={stopDiscussion}
              enabled={state === "live"}
              back={() => setShowAgents(false)}
            />
          )}
          <div className="room-thread" hidden={agentView}>
            {missed && collaboration && (
              <CatchUpBar
                count={missed.count}
                open={() => {
                  setRecap(missed.since);
                  setMissed(undefined);
                }}
                dismiss={() => setMissed(undefined)}
              />
            )}
            <main
              className="timeline"
              aria-busy={!room}
              ref={timeline}
              onScroll={(event) => {
                const element = event.currentTarget;
                followTimeline.current = shouldFollowTimeline(element);
              }}
            >
              <div className="conversation">
                {!room && state === "reconnecting" && (
                  <p className="working" role="status">
                    Retrying automatically. If this continues, ask the host to
                    check that the room is still open in Paseo.
                  </p>
                )}
                <Timeline
                  items={items}
                  collaboration={collaboration}
                  stop={stopDiscussion}
                  questions={questions}
                  onAnswer={answer}
                  onAnswerPrompts={answerPrompts}
                  answering={answering}
                  allowCopy={!!collaboration}
                  imageCache={imageCache}
                />
                {working && (
                  <div className="working" role="status">
                    <i className="pulse" aria-hidden="true" />
                    Host agent is working…
                  </div>
                )}
              </div>
            </main>
            <Composer
              sendTyping={sendTyping}
              onSend={send}
              mention={mention}
              routing={
                collaboration?.routing
                  ? {
                      collaboration,
                      recipients: roomRecipients(
                        participants,
                        collaboration,
                        selfId,
                      ),
                    }
                  : undefined
              }
              error={error}
              images={Boolean(secureInvite.current) && imageSupport}
              connected={state === "live"}
            />
          </div>
        </div>
        {recap && collaboration && (
          <CatchUpDialog
            highlights={roomHighlights(
              items,
              collaboration,
              questions,
              recap === "recent" ? undefined : recap,
            )}
            missed={recap !== "recent"}
            close={() => setRecap(undefined)}
            jump={jumpToHighlight}
          />
        )}
      </div>
    </InlineAgents.Provider>
  );
}
