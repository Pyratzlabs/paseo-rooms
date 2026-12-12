import { useState } from "react";
import type { HostRequest } from "../../../shared/host-approvals";
import type { SecureRoomSession } from "../secure-room-client";
import "./host-approvals.css";

type Decide = SecureRoomSession["decideAgent"];

function Request({ item, decide }: { item: HostRequest; decide: Decide }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const verify = item.owner === "unknown";
  async function respond(approve: boolean) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await decide(item.id, approve, verify && approve ? code : undefined);
    } catch {
      setError(
        verify && approve
          ? "Check the code with the owner and try again."
          : "Couldn’t confirm. Check the agents list before trying again.",
      );
      setCode("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="host-request">
      <div>
        <strong>
          <bdi>{item.name}</bdi>
        </strong>{" "}
        · <bdi>{item.ownerName}</bdi>
        <small>
          {verify
            ? "Ask the owner privately for the six-digit pairing code shown when they join."
            : item.owner === "self"
              ? "Your agent"
              : "Previously verified in this room"}
        </small>
        {error && <small role="alert">{error}</small>}
      </div>
      {verify && (
        <input
          aria-label={"Pairing code for " + item.name}
          placeholder="6-digit code"
          autoComplete="off"
          inputMode="numeric"
          maxLength={6}
          value={code}
          disabled={busy}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
        />
      )}
      <button
        type="button"
        className="agent-primary"
        disabled={busy || (verify && code.length !== 6)}
        onClick={() => void respond(true)}
      >
        Approve
      </button>
      <button
        type="button"
        className="agent-secondary"
        disabled={busy}
        onClick={() => void respond(false)}
      >
        Decline
      </button>
    </div>
  );
}

export function HostApprovals({
  requests,
  decide,
}: {
  requests?: HostRequest[];
  decide: Decide;
}) {
  if (!requests)
    return (
      <p className="host-approvals" role="status">
        Host access unavailable. In Paseo, choose Share session → Open as host
        again.
      </p>
    );
  if (!requests.length) return null;
  return (
    <section className="host-approvals" aria-label="Agent approvals">
      <strong role="status">
        {requests.length === 1
          ? "Agent request"
          : requests.length + " agent requests"}
      </strong>
      {requests.map((item) => (
        <Request key={item.id} item={item} decide={decide} />
      ))}
    </section>
  );
}
