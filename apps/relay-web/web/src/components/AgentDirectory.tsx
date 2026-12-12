import { useId, useState } from "react";
import type {
  RoomAgent,
  RoomAgentCollaboration,
} from "../../../shared/room-agents";
import { NavigationIcon } from "./NavigationIcon";
import { AgentActions } from "./AgentActions";
import type { ContextTarget } from "../agent-context";
import { AgentAvatar } from "./AgentAvatar";
import { ActivityLabel, AgentActivity } from "./Participants";
import "./room-agents.css";

export function AgentDirectory({
  agents,
  exchanges = [],
  working = false,
  owned,
  contextTargets,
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
  contextTargets: ContextTarget[];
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
        const target = mine
          ? contextTargets.find((t) => t.id === agent.id)
          : undefined;
        const feedback =
          removing === agent.id
            ? online
              ? "Removing…"
              : "Queued for removal"
            : updating === agent.id
              ? agent.paused
                ? "Resuming…"
                : "Pausing…"
              : target?.saved
                ? "Context saved"
                : target?.supported && !agent.offline
                  ? target.status
                  : undefined;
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
                  <small className="agent-details">
                    <bdi>{agent.ownerName}</bdi>
                    {agent.paused && (
                      <span className="agent-paused">· Paused</span>
                    )}
                    {agent.offline && <span>· Offline</span>}
                    {feedback && (
                      <span
                        role="status"
                        className="agent-feedback"
                        title={feedback}
                      >
                        · {feedback}
                      </span>
                    )}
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
              <AgentActions
                name={agent.name}
                target={target}
                paused={agent.paused}
                busy={!!updating || removing !== null}
                offline={!online}
                pause={
                  pause
                    ? async () => {
                        setPauseError(false);
                        setUpdating(agent.id);
                        try {
                          await pause(agent.id, !agent.paused);
                        } catch {
                          setPauseError(true);
                        } finally {
                          setUpdating(undefined);
                        }
                      }
                    : undefined
                }
                remove={() => remove(agent.id)}
              />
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
                <small>
                  {removing === agent.id
                    ? online
                      ? "Removing…"
                      : "Queued for removal"
                    : "Waiting for host approval"}
                </small>
              </span>
            </div>
            <AgentActions
              name={agent.name}
              busy={removing !== null}
              offline={!online}
              remove={() => remove(agent.id)}
            />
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
