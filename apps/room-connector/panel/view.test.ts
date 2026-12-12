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
