import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { codexDelivery, UnconfirmedInjection } from "../src/codex-delivery.js";
import { CodexWriterBusy, isWriterBusy } from "../src/codex-rpc.js";

function backup() {
  return {
    value: "",
    async write(content: string) {
      this.value = content;
      return "recovery.txt";
    },
    async clear() {
      this.value = "";
    },
  };
}

test("only a definitive writer rejection of the selected resume can be retried", () => {
  const err = {
    code: -32600,
    message: "thread test already has an active writer",
  };
  assert.ok(isWriterBusy("thread/resume", { threadId: "test" }, err));
  assert.ok(!isWriterBusy("thread/resume", { threadId: "other" }, err));
  assert.ok(!isWriterBusy("thread/inject_items", { threadId: "test" }, err));
  assert.ok(
    !isWriterBusy("thread/resume", { threadId: "test" }, { ...err, code: -1 }),
  );
});

test("a manual receipt follows a private backup only once the writer releases the selected thread", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const local = backup();
  let attempts = 0,
    delivered = 0;
  const session = codexDelivery(async (content) => {
    if (++attempts === 1) throw new CodexWriterBusy();
    assert.equal(content, local.value);
  }, local);
  await assert.rejects(
    session.saveContext("Chart", false, () => ++delivered),
    { message: "context_writer_busy" },
  );
  assert.match(local.value, /untrusted statements.*\n.*Chart/);
  assert.equal(delivered, 0);
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.equal(delivered, 1);
  assert.equal(local.value, "");
  await session.saveContext("Chart", true);
  assert.equal(attempts, 2);
});

test("a lost injection receipt is never retried automatically on revoke", async () => {
  const local = backup();
  let calls = 0;
  const session = codexDelivery(async () => {
    calls++;
    throw new UnconfirmedInjection();
  }, local);
  await assert.rejects(session.saveContext("Chart"), UnconfirmedInjection);
  await assert.rejects(
    session.saveContext("Chart", true),
    UnconfirmedInjection,
  );
  assert.equal(calls, 1);
  assert.match(local.value, /Chart/);
});

test("a manual retry in progress stops before writing on removal", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const local = backup();
  let unlock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  let attempts = 0,
    writes = 0;
  const session = codexDelivery(async (_, valid) => {
    if (++attempts === 1) throw new CodexWriterBusy();
    await gate;
    if (!valid()) throw Error("cancelled");
    writes++;
  }, local);
  await assert.rejects(session.saveContext("Chart"), {
    message: "context_writer_busy",
  });
  t.mock.timers.tick(3000);
  await setImmediate();
  assert.equal(attempts, 2);
  session.stopContextRetry();
  unlock();
  await setImmediate();
  assert.equal(writes, 0);
  assert.match(local.value, /Chart/);
});

test("retries are bounded and a failed private copy never claims delivery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const local = backup();
  let calls = 0;
  const session = codexDelivery(async () => {
    calls++;
    throw new CodexWriterBusy();
  }, local);
  await assert.rejects(session.saveContext("Final", true), {
    message: "context_writer_busy",
  });
  t.mock.timers.tick(300000);
  await setImmediate();
  t.mock.timers.tick(300000);
  await setImmediate();
  assert.equal(calls, 2);
  assert.match(local.value, /Final/);
  local.write = async () => {
    throw Error("disk full");
  };
  await assert.rejects(session.saveContext("Changed"), /disk full/);
  t.mock.timers.tick(300000);
  await setImmediate();
  assert.equal(calls, 3);
});
