import { strict as assert } from "node:assert";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { runInNewContext } from "node:vm";
import { html, script } from "./view.js";

test("model consent is scoped to the reviewed invitation and source, not a polling cycle", async () => {
  // Simulate a browser restoring checked controls before the first state response.
  const controls = new Map(
    Array.from(
      html.matchAll(/id="([^"]+)"/g),
      ([, id]) =>
        [id, Object.assign(new EventTarget(), { checked: true })] as const,
    ),
  );
  const el = (id: string) => controls.get(id)!;
  const change = (id: string, checked: boolean) => {
    el(id).checked = checked;
    el(id).dispatchEvent(new Event("change"));
  };
  const expectConsent = (file: boolean, model: boolean, confirmed: boolean) => {
    assert.equal(el("follow-file").checked, file);
    assert.equal(el("model").checked, model);
    assert.equal(el("consent").checked, confirmed);
  };
  let poll!: () => Promise<void>;
  runInNewContext(script, {
    document: { getElementById: el },
    location: { hash: "" },
    history: { state: { roomControls: "a".repeat(43) } },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        status: "idle",
        questions: [],
        sourceName: "project.txt",
        modelLabel: "Provider",
        suggestedBrief: "Q: When?\nA: Today.",
      }),
    }),
    setTimeout: (callback: typeof poll) => {
      poll = callback;
    },
  });
  await setImmediate();
  expectConsent(false, false, false);
  change("model", true);
  change("consent", true);
  await poll();
  expectConsent(false, true, true);

  change("follow-file", true);
  expectConsent(true, false, false);
  change("model", true);
  change("consent", true);
  await poll();
  expectConsent(true, true, true);
  change("follow-file", false);
  expectConsent(false, false, false);

  change("follow-file", true);
  change("model", true);
  change("consent", true);
  change("auto", false);
  expectConsent(false, false, false);
  change("auto", true);
  change("follow-file", true);
  change("model", true);
  change("consent", true);
  el("invite").dispatchEvent(new Event("input"));
  expectConsent(false, false, false);
});

class Control extends EventTarget {
  value = "";
  textContent = "";
  hidden = false;
  checked = false;
  required?: boolean;
  children: Control[] = [];
  get childElementCount() {
    return this.children.length;
  }
  append(...rows: Control[]) {
    this.children.push(...rows);
  }
  replaceChildren() {
    this.children = [];
  }
  focus() {}
  click() {
    this.dispatchEvent(new Event("click"));
  }
  requestSubmit() {
    this.dispatchEvent(new Event("submit"));
  }
}

function livePanel(
  state: Record<string, unknown>,
  sessions?: (body: { query: string; cursor?: string }) => unknown,
) {
  const controls = new Map(
    Array.from(html.matchAll(/id="([^"]+)"/g), ([, id]) => [id, new Control()]),
  );
  const el = (id: string) => controls.get(id)!;
  const calls: [string, unknown][] = [];
  runInNewContext(script, {
    document: { getElementById: el, createElement: () => new Control() },
    window: {},
    location: { hash: "" },
    history: { state: { roomControls: "a".repeat(43) } },
    fetch: async (url: string, init: { body: string }) => {
      const body = JSON.parse(init.body);
      if (url !== "/api/state") calls.push([url, body]);
      const value =
        url === "/api/state"
          ? { liveCodex: true, questions: [], ...state }
          : url === "/api/sessions"
            ? await sessions?.(body)
            : { relay: "wss://relay.example" };
      return { ok: true, json: async () => value };
    },
    setTimeout: (callback: () => void, delay: number) => {
      if (delay < 1000) callback(); // Run the search debounce without polling.
    },
  });
  return { el, calls };
}

test("local session search ignores stale responses and connects just the chosen session after review", async () => {
  let finish!: (value: unknown) => void;
  const first = new Promise((resolve) => {
    finish = resolve;
  });
  const session = {
    title: "<b>Storage</b>",
    project: "Mac",
    key: "private",
    updatedAt: 123,
  };
  const { el, calls } = livePanel({ status: "idle" }, ({ query, cursor }) => {
    if (!query) return first;
    return cursor
      ? { sessions: [session] }
      : {
          sessions: [{ ...session, key: "first", title: "Storage" }],
          nextCursor: "page2",
        };
  });
  await setImmediate();
  assert.ok(el("auto-choice").hidden);
  assert.ok(el("chat-code").hidden);
  assert.equal(el("session-picker").hidden, false);
  assert.equal(el("connection").hidden, true);
  assert.equal(el("invite").required, false);
  assert.equal(el("invite-label").textContent, "Personal agent invitation");
  assert.match(
    el("invite-help").textContent,
    /room tab.*Bring my agent.*Copy my agent invitation/,
  );
  el("session-search").value = " Storage ";
  el("session-search").dispatchEvent(new Event("input"));
  await setImmediate();
  finish({ sessions: [] });
  await setImmediate();
  assert.equal(el("sessions").childElementCount, 1);
  assert.equal(el("more-sessions").hidden, false);
  el("more-sessions").click();
  await setImmediate();
  assert.deepEqual(calls.at(-1), [
    "/api/sessions",
    { query: "Storage", cursor: "page2" },
  ]);
  assert.ok(el("more-sessions").hidden);
  assert.equal(
    el("sessions").children[1].children[0].textContent,
    session.title,
  );

  el("sessions").children[1].click();
  assert.equal(el("agent-name").value, session.title);
  assert.equal(el("session-picker").hidden, true);
  assert.equal(el("connection").hidden, false);
  assert.equal(el("invite-entry").hidden, false);
  assert.equal(el("invite").required, true);
  assert.equal(el("confirmation").hidden, true);
  el("invite").value = "https://room.example/#invite";
  el("invite").dispatchEvent(new Event("paste"));
  await setImmediate();
  assert.equal(el("invite-entry").hidden, true);
  assert.equal(el("confirmation").hidden, false);
  assert.equal(el("relay").textContent, "wss://relay.example");
  assert.equal(el("change-invite").hidden, false);
  el("consent").checked = true;
  el("change-invite").click();
  assert.equal(el("invite").value, "");
  assert.equal(el("invite-entry").hidden, false);
  assert.equal(el("confirmation").hidden, true);
  assert.equal(el("consent").checked, false);
  el("invite").value = "https://room.example/#invite";
  el("connection").requestSubmit();
  await setImmediate();
  el("consent").checked = true;
  el("change-session").click();
  assert.equal(el("connection").hidden, true);
  assert.equal(el("consent").checked, false);
  await setImmediate();
  el("sessions").children[0].click();
  await setImmediate();
  el("owner-name").value = "Alex";
  el("agent-name").value = "Disk agent";
  el("connection").requestSubmit();
  await setImmediate();
  assert.equal(calls.at(-1)?.[0], "/api/preview");
  el("consent").checked = true;
  el("connection").requestSubmit();
  await setImmediate();
  assert.deepEqual(calls.at(-1), [
    "/api/connect",
    {
      sessionKey: "first",
      ownerName: "Alex",
      agentName: "Disk agent",
      relay: "wss://relay.example",
      inviteUrl: "https://room.example/#invite",
      consent: true,
      returnContext: true,
    },
  ]);
});

const destination = {
  room: "Local environment",
  ownerName: "Jo",
  provider: "claude",
  relay: "wss://relay.example",
};

test("quick join shows the destination, skips invitation review and submits only the chosen local session and settings", async () => {
  const session = {
    title: "Free disk space",
    project: "Mac",
    key: "chosen",
    updatedAt: 123,
  };
  const { el, calls } = livePanel({ status: "idle", destination }, () => ({
    sessions: [session],
  }));
  await setImmediate();
  assert.equal(el("destination").hidden, false);
  assert.equal(el("destination").textContent, "Local environment · Jo");
  assert.match(el("connect-title").textContent, /Claude Code/);
  assert.equal(el("invite-entry").hidden, true);
  assert.equal(el("invite").required, false);
  el("connection").requestSubmit();
  assert.match(el("alert").textContent, /Choose a Claude Code session/);
  el("sessions").children[0].click();
  assert.equal(el("connection").hidden, false);
  assert.equal(el("confirmation").hidden, false);
  assert.equal(el("manual-consent").hidden, true);
  assert.equal(el("choose-owner").hidden, true);
  assert.equal(el("quick-replies").hidden, false);
  assert.equal(el("quick-auto").checked, true);
  assert.equal(el("agent-name").value, session.title);
  assert.equal(el("join").textContent, "Join room");
  assert.deepEqual(calls, [["/api/sessions", { query: "" }]]);
  el("quick-auto").checked = false;
  el("agent-name").value = "Disk agent";
  el("connection").requestSubmit();
  await setImmediate();
  assert.deepEqual(calls.slice(1), [
    [
      "/api/connect",
      {
        sessionKey: session.key,
        agentName: "Disk agent",
        consent: true,
        returnContext: true,
        automatic: false,
      },
    ],
  ]);
});

test("quick join keeps long titles local and respects the review choice after changing sessions", async () => {
  const session = {
    title: "Long private session title that cannot fit into a display name",
    project: "Mac",
    key: "chosen",
    updatedAt: 123,
  };
  const { el, calls } = livePanel(
    { status: "idle", destination: { ...destination, provider: "codex" } },
    () => ({ sessions: [session] }),
  );
  await setImmediate();
  el("sessions").children[0].click();
  assert.equal(el("agent-name").value, "Codex");
  el("quick-auto").checked = false;
  el("change-session").click();
  assert.equal(el("session-picker").hidden, false);
  assert.equal(el("connection").hidden, true);
  await setImmediate();
  el("sessions").children[0].click();
  assert.equal(el("quick-auto").checked, false);
  assert.ok(calls.every(([url]) => url === "/api/sessions"));
  el("connection").requestSubmit();
  await setImmediate();
  assert.deepEqual(calls.at(-1), [
    "/api/connect",
    {
      sessionKey: session.key,
      agentName: "Codex",
      consent: true,
      returnContext: true,
      automatic: false,
    },
  ]);
});

test("agent controls distinguish pending host approval from a connection retry", async () => {
  const pending = livePanel({ status: "pending", pairingCode: "123456" });
  const retrying = livePanel({ status: "approved", reconnecting: true });
  await setImmediate();
  assert.equal(pending.el("status").textContent, "Host approval needed");
  assert.equal(pending.el("pairing").hidden, false);
  assert.equal(pending.el("host-code").textContent, "123456");
  assert.equal(retrying.el("status").textContent, "Reconnecting…");
  assert.equal(retrying.el("pairing").hidden, true);
  assert.match(retrying.el("guidance").textContent, /reconnecting/);
});

test("pausing and resuming automatic replies keeps sensitive questions waiting for human review", async () => {
  const held = {
    id: "q",
    askedBy: "Jo",
    text: "Can you delete the old environments?",
    status: "pending",
    nativeShareKey: "held",
    liveError: "Review this request before sharing it with the session.",
  };
  const state = {
    status: "approved",
    destination,
    canAutomate: true,
    automatic: true,
    questions: [held],
  };
  const { el, calls } = livePanel(state);
  await setImmediate();
  assert.equal(el("pause").hidden, false);
  assert.equal(el("pause").textContent, "Pause automatic replies");
  assert.equal(el("attention").hidden, false);
  const card = el("turns").children[0];
  assert.ok(card.children.some((item) => item.textContent === held.liveError));
  assert.ok(
    card.children.some((item) => item.textContent === "Ask Claude Code"),
  );
  assert.deepEqual(calls, []);

  // Each button click refreshes the panel from the updated server state.
  state.automatic = false;
  el("pause").click();
  await setImmediate();
  assert.equal(el("pause").textContent, "Resume automatic replies");
  assert.match(el("guidance").textContent, /paused/);
  state.automatic = true;
  el("pause").click();
  await setImmediate();
  assert.equal(el("pause").textContent, "Pause automatic replies");
  assert.equal(el("attention").hidden, false);
  assert.deepEqual(calls, [
    ["/api/automatic", { enabled: false }],
    ["/api/automatic", { enabled: true }],
  ]);
});

test("a live question and the resulting draft each require a local click", async () => {
  const question = {
    id: "q",
    askedBy: "Jo",
    status: "pending",
    text: "Which environment?",
    nativeShareKey: "turn",
    liveError: "Try again",
  };
  const panel = {
    status: "approved",
    sessionTitle: "Disk",
    questions: [question],
  };
  const { el, calls } = livePanel(panel);
  await setImmediate();
  assert.deepEqual(calls, []);
  const card = el("turns").children[0];
  const ask = card.children.find((el) => el.textContent === "Ask Codex");
  assert.ok(ask);
  Object.assign(question, { working: true });
  // Record re-renders of this card after a state refresh.
  let current = card;
  Object.assign(card, {
    replaceWith(node: Control) {
      current = node;
    },
  });
  ask.click();
  await setImmediate();
  assert.deepEqual(calls, [["/api/share-with-chat", { shareKey: "turn" }]]);
  assert.ok(
    current.children.some((el) => el.textContent === "Stop and decline"),
  );

  const review = livePanel({
    ...panel,
    questions: [{ ...question, working: false, proposal: "Local env" }],
  });
  await setImmediate();
  assert.deepEqual(review.calls, []);
  const release = review
    .el("turns")
    .children[0].children.find((el) => el.textContent === "Send to room");
  assert.ok(release);
  release.click();
  await setImmediate();
  assert.deepEqual(review.calls, [
    [
      "/api/release",
      { id: "q", shareKey: "turn", proposed: "Local env", text: "Local env" },
    ],
  ]);
});
