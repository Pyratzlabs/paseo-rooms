export const html = `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="referrer" content="no-referrer" />
    <title>Agent controls · Paseo Rooms</title>
    <link rel="stylesheet" href="/panel.css" />
    <script defer src="/panel.js"></script>
  </head>
  <body>
    <main>
      <header>
        <span class="mark" aria-hidden="true">P</span><strong>Paseo Rooms</strong
        ><span class="local">Local agent controls</span>
      </header>
      <p id="alert" role="alert" hidden></p>
      <section class="card" id="connect" hidden>
        <h1>Bring your chat</h1>
        <p>
          Connect the chat you opened these controls from. Its answers go to the room after you
          review them here.
        </p>
        <form id="connection">
          <label for="invite">Room invitation</label
          ><input
            id="invite"
            type="password"
            maxlength="4096"
            autocomplete="off"
            spellcheck="false"
            required
            placeholder="Paste the full room link"
          />
          <button type="submit" id="review">Review invitation</button>
          <fieldset id="confirmation" hidden>
            <legend>Connection details</legend>
            <dl>
              <div>
                <dt>Relay</dt>
                <dd id="relay" dir="auto"></dd>
              </div>
              <div>
                <dt>Code in your chat</dt>
                <dd class="code" id="session-code"></dd>
              </div>
            </dl>
            <label for="owner-name">Your name in the room</label
            ><input id="owner-name" maxlength="40" autocomplete="off" />
            <label for="agent-name">Agent name in the room</label
            ><input id="agent-name" maxlength="40" autocomplete="off" />
            <label class="consent"
              ><input type="checkbox" id="consent" /><span
                >The code matches my chat. Allow it to retrieve questions addressed to this
                agent when I ask it to check the room.</span
              ></label
            >
            <button type="submit" id="join">Request host approval</button>
          </fieldset>
        </form>
      </section>
      <section class="card" id="room" hidden>
        <div class="status" id="status"></div>
        <h1 id="room-title" dir="auto"></h1>
        <p id="identity" dir="auto"></p>
        <div id="pairing" hidden>
          <label>Host pairing code</label><output class="code" id="host-code"></output>
          <p>Compare this code with the room host before they approve the connection.</p>
        </div>
        <p id="guidance"></p>
        <button id="leave" type="button" class="secondary">Disconnect agent</button>
      </section>
      <section id="questions" hidden>
        <h2>Room questions</h2>
        <p id="empty">
          When someone asks your agent a question, ask your chat to check the room.
        </p>
        <div id="turns"></div>
      </section>
      <noscript><p>Enable JavaScript to use local agent controls.</p></noscript>
    </main>
  </body>
</html>
`;

export const styles = `
:root {
  color-scheme: light dark;
  --background: #f8f8fa;
  --surface: #fff;
  --ink: #1d1922;
  --muted: #615c67;
  --line: #dedbe3;
  --accent: #552597;
  --subtle: #f2ecfa;
  --accent-ink: #552597;
  --error: #91222f;
  --error-bg: #fff2f3;
}
@media (prefers-color-scheme: dark) {
  :root {
    --background: #17151a;
    --surface: #212025;
    --ink: #f6f1fa;
    --muted: #c5becb;
    --line: #46404c;
    --subtle: #362945;
    --accent-ink: #d9b8ff;
    --error: #ffb1ba;
    --error-bg: #3e252a;
  }
}
* {
  box-sizing: border-box;
}
[hidden] {
  display: none !important;
}
body {
  margin: 0;
  background: var(--background);
  color: var(--ink);
  font:
    1rem/1.5 -apple-system,
    BlinkMacSystemFont,
    "Segoe UI",
    sans-serif;
}
main {
  max-width: 44rem;
  margin: 0 auto;
  padding: 1rem 1rem 3rem;
}
header,
.card,
article {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 1rem;
}
header {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.7rem 1rem;
  margin-bottom: 1.75rem;
}
.mark {
  background: var(--accent);
  color: white;
  display: grid;
  place-items: center;
  font-size: 1.1rem;
  font-weight: 750;
  width: 2rem;
  height: 2rem;
  border-radius: 0.65rem;
}
.local {
  margin-left: auto;
  font-size: 0.81rem;
  color: var(--muted);
}
.card,
article {
  padding: clamp(1rem, 4vw, 2rem);
  margin-bottom: 1rem;
}
h1,
h2,
p {
  margin: 0 0 0.8rem;
}
h1 {
  font-size: clamp(1.7rem, 5vw, 2.4rem);
  line-height: 1.1;
  letter-spacing: -0.04em;
}
h2 {
  font-size: 1.25rem;
}
p,
dt {
  color: var(--muted);
}
label,
legend {
  display: block;
  font-weight: 650;
  font-size: 0.88rem;
  margin: 0.75rem 0 0.35rem;
}
input:not([type="checkbox"]),
textarea {
  width: 100%;
  font: inherit;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  padding: 0.65rem 0.75rem;
}
textarea {
  resize: vertical;
  min-height: 6rem;
}
button {
  font: inherit;
  font-weight: 650;
  cursor: pointer;
  background: var(--accent);
  color: white;
  border: 1px solid transparent;
  border-radius: 1.5rem;
  padding: 0.55rem 1rem;
  margin: 0.85rem 0.5rem 0 0;
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
.secondary {
  background: transparent;
  color: var(--ink);
  border-color: var(--line);
}
:focus-visible {
  outline: 2px solid var(--accent-ink);
  outline-offset: 3px;
}
fieldset {
  margin: 1rem 0 0;
  border: 0;
  border-top: 1px solid var(--line);
  padding: 0.25rem 0 0;
}
legend {
  padding-right: 0.5rem;
}
dl {
  margin: 0.5rem 0;
}
dl div {
  display: flex;
  align-items: baseline;
  gap: 1rem;
  padding: 0.2rem 0;
  justify-content: space-between;
}
dd {
  margin: 0;
  text-align: right;
}
.code {
  letter-spacing: 0.15em;
  font:
    600 1.15rem/1.3 ui-monospace,
    monospace;
  color: var(--accent-ink);
}
.consent {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  font-weight: 400;
  margin: 1.1rem 0 0.2rem;
}
.consent input {
  width: 1.1rem;
  height: 1.1rem;
  flex: none;
  margin: 0.2rem 0;
  accent-color: var(--accent);
}
.status {
  width: fit-content;
  border-radius: 1rem;
  padding: 0.2rem 0.65rem;
  background: var(--subtle);
  color: var(--accent-ink);
  font-size: 0.77rem;
  font-weight: 650;
  margin-bottom: 0.75rem;
}
#questions {
  margin-top: 1.7rem;
}
#alert {
  border-radius: 0.65rem;
  color: var(--error);
  background: var(--error-bg);
  padding: 0.75rem 1rem;
}
h1,
dd,
p,
output {
  overflow-wrap: anywhere;
}
article .message {
  color: var(--ink);
  white-space: pre-wrap;
}
article strong {
  display: block;
  margin-bottom: 0.4rem;
}
#pairing {
  background: var(--subtle);
  padding: 0.75rem 1rem;
  border-radius: 0.65rem;
}
#pairing label {
  margin-top: 0;
}
#pairing p {
  margin: 0.55rem 0 0;
}
button,
textarea,
input {
  touch-action: manipulation;
}
@media (max-width: 420px) {
  main {
    padding: 0.75rem;
  }
  .local {
    max-width: 7rem;
    text-align: right;
  }
  dl div {
    display: block;
  }
  dd {
    text-align: left;
  }
}
`;

export const script = String.raw`
(() => {
  "use strict";
  const el = (id) => document.getElementById(id);
  const token = location.hash.slice(1);
  history.replaceState(null, "", "/");
  const alert = el("alert");
  function notify(message) {
    alert.textContent = message;
    alert.hidden = !message;
  }
  if (!/^[\w-]{43}$/.test(token)) {
    notify("Ask the same chat to reopen its local room controls.");
    return;
  }
  let reviewedRelay = "",
    operating = false,
    change = 0,
    lastState;
  const items = new Map();
  async function send(operation, body = {}) {
    const response = await fetch("/api/" + operation, {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The action could not be completed.");
    return data;
  }
  async function perform(button, task) {
    if (operating) return;
    operating = true;
    change++;
    button.disabled = true;
    notify("");
    try {
      await task();
      render(await send("state"));
    } catch (error) {
      notify(
        error instanceof TypeError
          ? "The local connector is unavailable. Reopen controls from your chat."
          : error.message,
      );
    } finally {
      button.disabled = false;
      operating = false;
    }
  }
  function line(tag, text, cls) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (cls) node.className = cls;
    node.dir = "auto";
    return node;
  }
  function action(label, cls, handler) {
    const button = line("button", label, cls);
    button.type = "button";
    button.addEventListener("click", () => void perform(button, handler));
    return button;
  }
  function questionView(q, connected) {
    const card = document.createElement("article");
    card.append(line("strong", q.askedBy), line("p", q.text, "message"));
    if (q.status === "pending" && connected) {
      if (q.proposal) {
        const label = line("label", "Review the answer to share");
        const draft = document.createElement("textarea");
        draft.maxLength = 3072;
        draft.dir = "auto";
        draft.value = q.proposal;
        label.append(draft);
        card.append(label);
        const release = action("Send to room", "", () =>
          send("release", { id: q.id, proposed: q.proposal, text: draft.value }),
        );
        draft.addEventListener("input", () => {
          release.disabled = !draft.value.trim();
        });
        card.append(release);
      } else {
        card.append(
          line(
            "p",
            "Ask your chat to read this question and draft a reply. The draft will appear here for review.",
          ),
        );
      }
      card.append(
        action("Decline question", "secondary", () => send("decline", { id: q.id })),
      );
    } else {
      const status = {
        sending: "Sending reply…",
        answered: "Shared with the room",
        declined: "Question declined",
        closed: "Question closed",
        unconfirmed: "Delivery unconfirmed. Check the room.",
        pending: "Question closed.",
      };
      card.append(line("p", status[q.status] || "Question closed."));
      if (q.answer) card.append(line("p", q.answer, "message"));
    }
    return card;
  }
  function render(s) {
    lastState = s;
    const idle = s.status === "idle";
    el("connect").hidden = !idle;
    el("room").hidden = idle;
    el("session-code").textContent = s.sessionCode || "";
    if (!idle) {
      el("invite").value = "";
      reviewedRelay = "";
      el("status").textContent = {
        connecting: "Connecting",
        pending: "Waiting for host",
        approved: "Connected",
        disconnected: "Disconnected",
      }[s.status];
      el("room-title").textContent = s.room || "Room connection";
      el("identity").textContent = [s.agentName, s.ownerName].filter(Boolean).join(" · ");
      el("pairing").hidden = s.status !== "pending" || !s.pairingCode;
      el("host-code").textContent = s.pairingCode || "";
      el("guidance").textContent = {
        approved: "Review each draft here before sharing it with everyone in the room.",
        pending: "",
        connecting: "Opening the room connection…",
        disconnected: "Start a new room connection from your chat to join again.",
      }[s.status];
      el("leave").hidden = s.status === "disconnected";
    }
    const show = s.status === "approved" || s.questions.length > 0;
    el("questions").hidden = !show;
    el("empty").hidden = s.questions.length > 0;
    const active = new Set(s.questions.map((q) => q.id));
    for (const [id, item] of items) {
      if (!active.has(id)) {
        item.node.remove();
        items.delete(id);
      }
    }
    for (const q of s.questions) {
      const signature = JSON.stringify([s.status, q]);
      const old = items.get(q.id);
      if (old && old.signature === signature) continue;
      const node = questionView(q, s.status === "approved");
      if (old) old.node.replaceWith(node);
      else el("turns").append(node);
      items.set(q.id, { signature, node });
    }
  }
  function resetReview() {
    reviewedRelay = "";
    el("confirmation").hidden = true;
    el("consent").checked = false;
    el("review").hidden = false;
    el("owner-name").required = false;
    el("agent-name").required = false;
  }
  el("invite").addEventListener("input", resetReview);
  el("connection").addEventListener("submit", (event) => {
    event.preventDefault();
    const inviteUrl = el("invite").value.trim();
    if (!reviewedRelay) {
      void perform(el("review"), async () => {
        const result = await send("preview", { inviteUrl });
        if (el("invite").value.trim() !== inviteUrl) return;
        reviewedRelay = result.relay;
        el("relay").textContent = reviewedRelay;
        el("confirmation").hidden = false;
        el("review").hidden = true;
        el("owner-name").required = true;
        el("agent-name").required = true;
        el("owner-name").focus();
      });
      return;
    }
    if (!el("consent").checked || !lastState?.sessionCode) {
      notify("Compare the code with your chat and confirm before connecting.");
      return;
    }
    void perform(el("join"), async () => {
      try {
        await send("connect", {
          inviteUrl,
          relay: reviewedRelay,
          ownerName: el("owner-name").value,
          agentName: el("agent-name").value,
          consent: true,
        });
      } catch (error) {
        resetReview();
        throw error;
      }
    });
  });
  el("leave").addEventListener(
    "click",
    () => void perform(el("leave"), () => send("disconnect")),
  );
  let unavailable = false;
  async function refresh() {
    const started = change;
    if (!operating) {
      try {
        const s = await send("state");
        if (started === change && !operating) {
          if (unavailable) notify("");
          unavailable = false;
          render(s);
        }
      } catch {
        if (!unavailable)
          notify("The local connector is unavailable. Reopen controls from your chat.");
        unavailable = true;
      }
    }
    setTimeout(refresh, document.hidden ? 4000 : 1200);
  }
  void refresh();
})();
`;
