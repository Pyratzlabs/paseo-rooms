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
        <p id="destination" class="status" hidden></p>
        <h1 id="connect-title">Bring your chat</h1>
        <p id="connect-help">
          Choose what this chat can share with people in the room.
        </p>
        <div id="session-picker" hidden>
          <label for="session-search">Find a session</label>
          <input id="session-search" type="search" autocomplete="off" maxlength="100"
            spellcheck="false" placeholder="Search by title" aria-controls="sessions" />
          <div id="sessions" role="group" aria-label="Codex sessions"></div>
          <div id="session-status" role="status"></div>
          <button type="button" class="secondary" id="more-sessions" hidden>Show more</button>
        </div>
        <div id="selection" hidden>
          <div><small>Selected session</small><strong id="selected-title" dir="auto"></strong></div>
          <button type="button" class="secondary" id="change-session">Change</button>
        </div>
        <form id="connection" autocomplete="off">
          <div id="invite-entry">
          <label for="invite" id="invite-label">Room invitation</label>
          <p id="invite-help">In the room tab, open <strong>Bring my agent</strong> and copy the invitation for your app. Paste it only here.</p>
          <input
            id="invite"
            aria-describedby="invite-help"
            type="password"
            maxlength="4096"
            autocomplete="off"
            spellcheck="false"
            required
            placeholder="Paste the invitation here"
          />
          <button type="submit" id="review">Review invitation</button>
          </div>
          <fieldset id="confirmation" hidden>
            <legend id="settings-label">Connection details</legend>
            <dl id="connection-info">
              <div>
                <dt>Relay</dt>
                <dd id="relay" dir="auto"></dd>
              </div>
              <div id="chat-code">
                <dt>Code in your chat</dt>
                <dd class="code" id="session-code"></dd>
              </div>
            </dl>
            <div id="choose-owner"><label for="owner-name">Your name in the room</label
            ><input id="owner-name" maxlength="40" autocomplete="off" />
            </div><label for="agent-name">Agent name in the room</label
            ><input id="agent-name" maxlength="40" autocomplete="off" />
            <label class="consent" id="auto-choice"><input type="checkbox" id="auto" /><span>Answer automatically from approved information</span></label>
            <div id="brief-controls" hidden>
              <label id="file-option" class="consent" hidden><input type="checkbox" id="follow-file" /><span id="file-label"></span></label>
              <div id="fixed-brief">
              <label for="brief">Information this agent may share</label>
              <textarea id="brief" maxlength="6000" placeholder="Q: When do credits renew?&#10;A: On the first day of each month."></textarea>
              <p>Each Q: and A: pair can answer a matching question while your chat is idle. Other answers can be reviewed here.</p>
              </div>
              <label id="model-option" class="consent" hidden><input type="checkbox" id="model" /><span id="model-label"></span></label>
            </div>
            <div id="quick-replies" hidden>
              <label class="consent"><input type="checkbox" id="quick-auto" checked /><span><strong>Answer routine questions automatically</strong></span></label>
              <p>Replies use this session’s context and your account’s usage allowance. Everyone in the room can see answers. Private details can slip through. Turn this off to review every reply.</p>
            </div>
            <label class="consent" id="manual-consent"
              ><input type="checkbox" id="consent" /><span id="consent-label"
                >The code matches my chat. Connect it with the sharing settings above.</span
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
        <p id="private-session" hidden><span id="session-label">Local Codex session</span> · <bdi id="session-title"></bdi></p>
        <div id="pairing" hidden>
          <label>Host pairing code</label><output class="code" id="host-code"></output>
          <p>Compare this code with the room host before they approve the connection.</p>
        </div>
        <p id="guidance"></p>
        <p id="attention" role="status" hidden></p>
        <button id="pause" type="button" hidden>Pause automatic replies</button>
        <button id="alerts" type="button" class="secondary" hidden>Enable desktop alerts</button>
        <button id="leave" type="button" class="secondary">Disconnect agent</button>
      </section>
      <section id="questions" hidden>
        <h2>Room questions</h2>
        <p id="empty">
          Questions addressed to your agent will appear here.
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
  color-scheme: dark;
  --background: #15111d;
  --surface: #211a2d;
  --ink: #f6f1fa;
  --muted: #c5becb;
  --line: #51425f;
  --subtle: #362945;
  --accent: #7336b9;
  --accent-ink: #dfc5ff;
  --error: #ffb1ba;
  --error-bg: #3e252a;
}
* {
  box-sizing: border-box;
}
[hidden] {
  display: none !important;
}
body {
  margin: 0;
  min-height: 100dvh;
  background: radial-gradient(ellipse at 4% 12%, #2b1d3d, transparent 66%), var(--background);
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
  background: var(--background);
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
  min-width: 0;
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
#sessions {
  margin-top: 0.65rem;
  max-height: min(17rem, 38vh);
  overflow: auto;
  overscroll-behavior: contain;
}
#sessions button, #selection {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  justify-content: space-between;
  border-radius: 0.6rem;
  padding: 0.6rem 0.75rem;
  overflow-wrap: anywhere;
}
#sessions button {
  width: 100%;
  margin: 0;
  text-align: left;
  background: transparent;
  color: var(--ink);
}
#sessions button:hover, #sessions button:focus-visible, #selection {
  background: var(--subtle);
}
#sessions button:focus-visible {
  outline-offset: -2px;
}
#sessions small, #session-status, #selection small {
  display: block;
  color: var(--muted);
  font-size: 0.82rem;
  font-weight: 400;
}
#sessions time {
  flex: none;
  font-size: 0.8rem;
  font-weight: 400;
  color: var(--muted);
}
#selection button {
  margin: 0;
  flex: none;
}
#selection strong {
  display: block;
}
#destination {max-width:100%; overflow-wrap:anywhere}
#quick-replies p {font-size:0.875rem; margin-inline-start:1.75rem}
#quick-replies label {margin-bottom:0.25rem}
#quick-replies:not([hidden]) ~ #join {background:#773bc1; width:100%; min-height:2.9rem}
#pause {background:var(--accent-ink);color:var(--background)}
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
  // Bind restored controls to this navigation entry; a new visit to / has none.
  const fragment = location.hash.slice(1);
  const token = fragment || history.state?.roomControls || "";
  if (fragment && /^[\w-]{43}$/.test(fragment)) {
    try { history.replaceState({ roomControls: fragment }, "", "/"); }
    catch { /* The fragment still permits refresh when history writes are disabled. */ }
  }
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
  let seeded = false, previousAttention = new Set(), desktopAlert;
  const providerName = () => lastState?.destination?.provider === "claude" ? "Claude Code" : "Codex";
  const unavailableMessage = () => lastState?.destination
    ? "Open Bring my agent in the room to reconnect."
    : lastState?.liveCodex
    ? "The local connector is unavailable. Restart the Codex connector in Terminal."
    : "The local connector is unavailable. Reopen controls from your chat.";
  function refreshBrief() {
    const live = el("follow-file").checked;
    el("brief-controls").hidden = !el("auto").checked;
    el("fixed-brief").hidden = live;
    el("brief").required = !live && el("auto").checked && !!reviewedRelay;
    el("model-label").textContent = "Allow " + (lastState?.modelLabel || "the configured model") + (live ? " to receive the current file and question when a single fact cannot answer it" : " to answer from this brief and published exchanges") + " (up to 48 paid requests per rolling day).";
  }
  function resetSharingConsent() {
    el("follow-file").checked = false;
    resetModelConsent();
  }
  function resetModelConsent() {
    el("model").checked = false;
    el("consent").checked = false;
    refreshBrief();
  }
  el("follow-file").addEventListener("change", resetModelConsent);
  el("auto").addEventListener("change", resetSharingConsent);
  el("model").addEventListener("change", () => { el("consent").checked = false; });
  function showAttention(s) {
    const pending = s.status === "approved" ? s.questions.filter(q => q.status === "pending" && !q.working) : [];
    const count = pending.length;
    const message = count === 1 ? "One room question needs your attention." : count + " room questions need your attention.";
    const keys = new Set(pending.map(q => q.id + (q.proposal ? ":draft" : ":question")));
    el("attention").hidden = !count;
    if (el("attention").textContent !== message) el("attention").textContent = message;
    document.title = (count ? "(" + count + ") " : "") + "Agent controls · Paseo Rooms";
    el("alerts").hidden = s.status !== "approved" || !("Notification" in window) || Notification.permission !== "default";
    if (count && [...keys].some(k => !previousAttention.has(k)) && document.hidden && "Notification" in window && Notification.permission === "granted") {
      try {
        desktopAlert = new Notification("Paseo Rooms needs your attention", {body: message, tag: "paseo-room-question"});
        desktopAlert.onclick = () => { window.focus(); el("questions").scrollIntoView(); desktopAlert?.close(); };
      } catch { /* The tab badge works on browsers without desktop notifications. */ }
    } else if (!count) desktopAlert?.close();
    previousAttention = keys;
  }
  el("alerts").addEventListener("click", async () => {
    try { await Notification.requestPermission(); } catch { notify("Desktop notifications are unavailable in this browser."); }
    if (lastState) showAttention(lastState);
  });
  el("pause").addEventListener("click", () => void perform(el("pause"), () => send("automatic", { enabled: !lastState?.automatic })));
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
          ? unavailableMessage()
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
  let sessionKey, sessionRequest = 0, cursor;
  const search = el("session-search"), results = el("sessions"), more = el("more-sessions");
  function chooseSession(session) {
    if (operating || lastState?.status !== "idle") return;
    ++sessionRequest;
    sessionKey = session?.key;
    resetReview();
    el("session-picker").hidden = !!session;
    el("selection").hidden = !session;
    el("review").disabled = !session;
    if (!session) {
      search.focus();
      void findSessions();
      return;
    }
    el("selected-title").textContent = session.title;
    const title = session.title.trim();
    el("agent-name").value = title.length <= 40 && !/[\u0000-\u001f\u007f]/u.test(title) ? title : "";
    if (lastState?.destination) {
      el("confirmation").hidden = false;
      el("agent-name").required = true;
      if (!el("agent-name").value) el("agent-name").value = providerName();
      el("agent-name").focus();
      return;
    }
    el("invite").focus();
    if (el("invite").value.includes("#")) el("connection").requestSubmit(el("review"));
  }
  function sessionButton(session) {
    const button = document.createElement("button");
    button.type = "button";
    const name = line("span", session.title);
    if (session.project) name.append(line("small", session.project));
    const date = new Date(session.updatedAt * 1000);
    const stamp = line("time", date.toLocaleDateString(undefined, {month:"short", day:"numeric"}));
    stamp.title = date.toLocaleString();
    button.append(name, stamp);
    button.addEventListener("click", () => chooseSession(session));
    return button;
  }
  async function findSessions(after) {
    const request = ++sessionRequest;
    if (!after) results.replaceChildren();
    const status = el("session-status");
    status.textContent = "Looking for " + providerName() + " sessions…";
    more.hidden = true;
    cursor = after;
    try {
      const {sessions, nextCursor} = await send("sessions", {query: search.value.trim(), cursor: after});
      if (request !== sessionRequest) return;
      const rows = sessions.map(sessionButton);
      results.append(...rows);
      cursor = nextCursor;
      more.textContent = "Show more";
      more.hidden = !cursor;
      status.textContent = results.childElementCount ? "" : "No sessions found. Try a different title or check your " + providerName() + " sign-in.";
      if (after && rows.length) rows[0].focus();
    } catch {
      if (request !== sessionRequest) return;
      status.textContent = "Couldn’t load local sessions. Check that " + providerName() + " is installed and signed in.";
      more.textContent = "Try again";
      more.hidden = false;
    }
  }
  search.addEventListener("input", () => {
    const request = ++sessionRequest;
    results.replaceChildren();
    more.hidden = true;
    el("session-status").textContent = "";
    setTimeout(() => { if (request === sessionRequest) void findSessions(); }, 180);
  });
  more.addEventListener("click", () => void findSessions(cursor));
  el("change-session").addEventListener("click", () => chooseSession());
  for (const id of ["owner-name", "agent-name"]) {
    el(id).addEventListener("input", () => { el("consent").checked = false; });
  }
  function setupLiveCodex() {
    el("connect-title").textContent = "Connect a Codex session";
    el("connect-help").textContent = "Choose an idle session. This list stays on your computer. The room sees the names you choose and the replies you send.";
    el("invite-label").textContent = "Personal agent invitation";
    el("invite-help").textContent = "In the room tab, open Bring my agent → ChatGPT → Setup help → Manual Codex setup. Click “Copy my agent invitation” and paste it here. The link you used to join the room won’t work.";
    el("session-picker").hidden = false;
    el("review").disabled = true;
    el("chat-code").hidden = true;
    el("auto-choice").hidden = true;
    el("consent-label").textContent = "Connect this session. Questions I forward and their drafts become part of this chat’s history. I’ll review each draft before sharing it.";
    const destination = lastState.destination;
    if (destination) {
      el("destination").hidden = false;
      el("destination").textContent = destination.room + " · " + destination.ownerName;
      el("connect-title").textContent = "Choose a " + providerName() + " session";
      el("connect-help").textContent = "Only you see this list. Each reply uses a private, read-only copy of the session. Your original chat stays unchanged.";
      el("sessions").ariaLabel = providerName() + " sessions";
      for (const id of ["invite-entry","connection-info","choose-owner","manual-consent"]) el(id).hidden = true;
      el("invite").required = false;
      el("quick-replies").hidden = false;
      el("quick-auto").checked = true;
      el("settings-label").textContent = "Sharing with " + destination.room;
      el("join").textContent = "Join room";
      search.focus();
    }
    void findSessions();
  }
  function questionView(q, connected, live) {
    const card = document.createElement("article");
    card.append(line("strong", q.askedBy), line("p", q.text, "message"));
    if (q.status === "pending" && connected) {
      if (live && q.liveError) card.append(line("p", q.liveError));
      if (q.proposal) {
        const label = line("label", "Review the answer to share");
        const draft = document.createElement("textarea");
        draft.maxLength = 3072;
        draft.dir = "auto";
        draft.value = q.proposal;
        label.append(draft);
        card.append(label);
        const release = action("Send to room", "", () =>
          send("release", { id: q.id, shareKey:q.nativeShareKey, proposed: q.proposal, text: draft.value }),
        );
        draft.addEventListener("input", () => {
          release.disabled = !draft.value.trim();
        });
        card.append(release);
      } else if (live) {
        if (q.working) {
          card.append(line("p", providerName() + " is drafting a reply…"));
        } else {
          card.append(action("Ask " + providerName(), "", () => send("share-with-chat", {shareKey: q.nativeShareKey})));
        }
      } else {
        card.append(
          line(
            "p",
            q.working ? "Checking the room brief…" : q.sharedWithChat ? "Shared with your private chat. You can ask it to draft a reply." : "You can reply here or share this question with your private chat.",
          ),
        );
      }
      if (!live && !q.working && !q.proposal) {
        const manual = document.createElement("div");
        const label = line("label", "Your reply to the room");
        const reply = document.createElement("textarea");
        reply.maxLength = 3072;
        label.append(reply);
        const release = action("Send reply", "", () => send("answer", {id: q.id, shareKey:q.nativeShareKey, text: reply.value}));
        release.disabled = true;
        reply.addEventListener("input", () => { release.disabled = !reply.value.trim(); });
        manual.append(label, release);
        card.append(manual);
        if (!q.sharedWithChat) {
          card.append(action("Share this question with my private chat", "secondary", () =>
            send("share-with-chat", {shareKey: q.nativeShareKey})));
        }
      }
      card.append(
        action(live && q.working ? "Stop and decline" : "Decline question", "secondary", () => send("decline", { id: q.id, shareKey:q.nativeShareKey })),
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
    if (idle && !seeded) {
      seeded = true;
      el("brief").value = s.suggestedBrief || "";
      el("auto").checked = !s.liveCodex && !!s.suggestedBrief;
      el("model-option").hidden = !s.modelLabel;
      el("file-option").hidden = !s.sourceName;
      el("file-label").textContent = "Follow " + (s.sourceName || "local notes") + " instead. Allow replies from every line and future edits. Use only a dedicated room file with one shareable fact per line.";
      resetSharingConsent();
      if (s.liveCodex) setupLiveCodex();
    }
    showAttention(s);
    el("room").hidden = idle;
    el("session-code").textContent = s.sessionCode || "";
    if (!idle) {
      if (sessionKey || !el("session-picker").hidden) {
        ++sessionRequest;
        sessionKey = undefined;
        el("session-picker").hidden = true;
        el("selected-title").textContent = "";
        search.value = "";
        results.replaceChildren();
      }
      el("invite").value = "";
      reviewedRelay = "";
      el("status").textContent = s.reconnecting ? "Reconnecting…" : {
        connecting: "Connecting",
        pending: "Waiting for host",
        approved: "Connected",
        disconnected: "Disconnected",
      }[s.status];
      el("room-title").textContent = s.room || "Room connection";
      el("identity").textContent = [s.agentName, s.ownerName].filter(Boolean).join(" · ");
      el("private-session").hidden = !s.sessionTitle || s.status === "disconnected";
      el("session-title").textContent = s.sessionTitle || "";
      el("session-label").textContent = "Local " + providerName() + " session";
      el("pairing").hidden = s.status !== "pending" || !s.pairingCode;
      el("host-code").textContent = s.pairingCode || "";
      el("guidance").textContent = {
        approved: !s.automatic ? "Review drafts here before sharing them with everyone in the room." : s.sourceUnavailable ? "Check your project file. Answer outstanding questions below." : s.followingSource ? "Following " + s.sourceName + " for each question. Open questions below need your attention." : "Automatic replies are on. Open questions below need your attention.",
        pending: "",
        connecting: "Opening the room connection…",
        disconnected: s.liveCodex ? "Run the Codex connector again to join a room." : "Start a new room connection from your chat to join again.",
      }[s.status];
      if (s.liveCodex && s.status === "approved")
        el("guidance").textContent = "Choose Ask Codex to forward a question. Leave the session idle while Codex drafts. The draft stays private until you send it.";
      if (s.destination && s.status === "approved")
        el("guidance").textContent = s.automatic
          ? "Routine questions get automatic replies. Sensitive questions and actions wait for your review here. Your agent can only answer in text."
          : "Automatic replies are paused. You can review individual questions below.";
      if (s.destination && s.status === "disconnected")
        el("guidance").textContent = "To reconnect, choose Bring my agent in the room.";
      el("leave").hidden = s.status === "disconnected";
      el("pause").hidden = s.status !== "approved" || !s.canAutomate;
      el("pause").textContent = s.automatic ? "Pause automatic replies" : "Resume automatic replies";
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
      const node = questionView(q, s.status === "approved", s.liveCodex);
      if (old) old.node.replaceWith(node);
      else el("turns").append(node);
      items.set(q.id, { signature, node });
    }
  }
  function resetReview() {
    reviewedRelay = "";
    el("confirmation").hidden = true;
    resetSharingConsent();
    el("review").hidden = false;
    el("owner-name").required = false;
    el("agent-name").required = false;
  }
  el("invite").addEventListener("input", resetReview);
  // Pasting a complete invitation can go straight to its local review.
  el("invite").addEventListener("paste", () => setTimeout(() => {
    if (!operating && !reviewedRelay && !el("review").disabled && el("invite").value.includes("#"))
      el("connection").requestSubmit(el("review"));
  }, 0));
  el("connection").addEventListener("submit", (event) => {
    event.preventDefault();
    const live = lastState?.liveCodex;
    if (live && !sessionKey) {
      notify("Choose a " + providerName() + " session first.");
      search.focus();
      return;
    }
    if (lastState?.destination) {
      void perform(el("join"), () => send("connect", {
        sessionKey, agentName: el("agent-name").value, consent: true, automatic: el("quick-auto").checked,
      }));
      return;
    }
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
        refreshBrief();
        el("owner-name").focus();
      });
      return;
    }
    if (!el("consent").checked || (!live && !lastState?.sessionCode)) {
      notify(live ? "Confirm the selected session before connecting." : "Compare the code with your chat and confirm before connecting.");
      return;
    }
    if (!live && el("auto").checked && !el("follow-file").checked && !el("model").checked && !/^Q:[ \t]*(.+)\r?\nA:[ \t]*(.+)$/im.test(el("brief").value)) {
      notify("Add a Q: line and an A: line below it, or turn off automatic replies.");
      el("brief").focus();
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
          ...(live ? {sessionKey} : {
            automatic: el("auto").checked,
            approvedBrief: el("auto").checked && !el("follow-file").checked ? el("brief").value : "",
            followSource: el("auto").checked && el("follow-file").checked,
            useModel: el("auto").checked && el("model").checked,
          }),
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
          notify(unavailableMessage());
        unavailable = true;
      }
    }
    setTimeout(refresh, document.hidden ? 4000 : 1200);
  }
  void refresh();
})();
`;
