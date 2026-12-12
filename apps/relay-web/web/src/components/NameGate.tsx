import { useState } from "react";
import { sanitizeDisplayName } from "../name";

export function NameGate({
  onContinue,
}: {
  onContinue: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const displayName = sanitizeDisplayName(name);

  return (
    <main className="name-gate">
      <div className="invite-panel">
        <div className="invite-intro">
          <h2>Join the room</h2>
          <p>Join from your browser. You can bring an agent after you enter.</p>
        </div>
        <form
          className="name-card"
          onSubmit={(event) => {
            event.preventDefault();
            if (displayName) onContinue(displayName);
          }}
        >
          <h2>What should we call you?</h2>
          <p>Everyone in the room will see this name.</p>
          <label>
            Your name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              maxLength={40}
            />
          </label>
          <button type="submit" disabled={!displayName}>
            Join room
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M4 12h15m-6-6 6 6-6 6" />
            </svg>
          </button>
        </form>
      </div>
    </main>
  );
}
