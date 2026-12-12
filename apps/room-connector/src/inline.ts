import { spawnSync } from "node:child_process";
import {
  launchKey,
  HANDOFF_ORIGIN,
} from "../../relay-web/src/relay/connector-handoff.js";
import {
  ownerLink,
  type OwnerSend,
} from "../../relay-web/shared/owner-link.js";
import { RoomBridge } from "./bridge.js";
import { liveClaude } from "./live-claude.js";
import { liveCodex } from "./live-codex.js";
import { receiveInlineJoin } from "./join.js";
import { inlinePanel } from "./inline-panel.js";

export async function runInline() {
  if (!process.stdin.isTTY || !process.stderr.isTTY)
    throw new Error("Open a terminal to pair.");
  // Always mint the pairing secret on the computer with the sessions. A code
  // supplied by someone in a room must never authorize browsing this computer.
  const key = launchKey();
  const code = "prc1_" + key;
  const copied =
    process.platform === "darwin" &&
    spawnSync("/usr/bin/pbcopy", [], {
      input: code,
      timeout: 2000,
      stdio: ["pipe", "ignore", "ignore"],
    }).status === 0;
  console.error(
    copied ? "Private code copied." : "Copy this private code: " + code,
  );
  console.error(
    "Paste it only into the private code field at " +
      HANDOFF_ORIGIN +
      " within 90 seconds. Never share it in chat. Ctrl+C cancels.",
  );
  const { control, ...join } = await receiveInlineJoin(key).catch(() => {
    console.error("Pairing failed or expired. Start again in Bring my agent.");
    throw new Error("No pairing.");
  });
  const provider = join.provider === "codex" ? liveCodex() : liveClaude();
  let handle: ReturnType<typeof inlinePanel>;
  let close: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    // A final local delivery can outlive the room connection. Ctrl+C must
    // still let the owner stop that wait and keep the private recovery file.
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    clearInterval(timer);
    close?.();
    void bridge.close().catch(() => {
      process.exitCode = 1;
    });
  }
  const bridge = RoomBridge.forCodex(
    provider,
    () => setTimeout(stop, 800).unref(),
    join,
    (actions) => {
      handle = inlinePanel(actions, join);
    },
  );
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  await bridge.start();
  if (stopped) return;
  console.error(
    "Choose your session in the room. Keep Terminal open. Ctrl+C disconnects.",
  );
  // Every owner request is bound to this connector and this room only. Do not
  // replay actions after a connection loss, even if a receipt went missing.
  let send: OwnerSend | undefined;
  let previous = "";
  let lastSent = 0;
  let busy = 0;
  async function push() {
    const reply = send;
    if (!reply || busy) return;
    const state = await handle({ type: "state" });
    if (send !== reply || busy) return;
    const current = JSON.stringify(state);
    if (current !== previous || Date.now() - lastSent >= 15_000) {
      reply({ state });
      previous = current;
      lastSent = Date.now();
    }
  }
  close = ownerLink(control, "connector", {
    ready(reply) {
      send = reply;
      previous = "";
      void push().catch(stop);
    },
    offline() {
      send = undefined;
    },
    expired() {
      console.error(
        "The room is no longer connected. Reconnect from Bring my agent.",
      );
      stop();
    },
    receive(value) {
      if (
        !value ||
        typeof value !== "object" ||
        !("id" in value) ||
        typeof value.id !== "number" ||
        !Number.isSafeInteger(value.id) ||
        !("action" in value)
      )
        return;
      const reply = send;
      const id = value.id;
      if (!reply) return;
      if (busy >= 4) return reply({ id, error: true });
      ++busy;
      void handle(value.action)
        .then(
          (result) => {
            if (reply === send) reply({ id, result });
          },
          () => {
            if (reply === send) reply({ id, error: true });
          },
        )
        .finally(() => {
          --busy;
        });
    },
  });
  timer = setInterval(() => void push().catch(stop), 600);
}
