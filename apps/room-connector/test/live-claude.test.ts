import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { liveClaude } from "../src/live-claude.js";

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "Claude room test "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const project = join(dir, "projects", "-private-project");
  await mkdir(project, { recursive: true });
  async function session(title?: string, custom = true) {
    const id = randomUUID();
    const file = join(project, id + ".jsonl");
    const rows: object[] = [
      {
        type: "user",
        sessionId: id,
        cwd: "/private/location/Storage",
        message: { content: "Private prompt" },
        isSidechain: false,
      },
    ];
    if (title)
      rows.push(
        custom
          ? { type: "custom-title", customTitle: title, sessionId: id }
          : { type: "ai-title", aiTitle: title, sessionId: id },
      );
    await writeFile(
      file,
      rows.map((row) => JSON.stringify(row)).join("\n") + "\n",
    );
    return { file, id };
  }
  return { dir, project, session };
}

test("Claude search returns local titles and project labels only, with bounded pages and opaque handles", async (t) => {
  const { dir, project, session } = await fixture(t);
  const { file, id } = await session("Atlas pilot");
  await session("Planning summary", false);
  for (let i = 0; i < 30; ++i) await session();
  await writeFile(join(project, "unrelated.jsonl"), await readFile(file));
  if (process.platform !== "win32")
    await symlink(file, join(project, randomUUID() + ".jsonl"));
  const provider = liveClaude(dir);
  const page = await provider.list("storage", undefined, t.signal);
  assert.equal(page.sessions.length, 30);
  assert.ok(page.nextCursor);
  const next = await provider.list("storage", page.nextCursor, t.signal);
  assert.equal(next.sessions.length, 2);
  assert.equal(next.nextCursor, undefined);
  assert.doesNotMatch(
    JSON.stringify([page, next]),
    /private|prompt|[.]jsonl|[a-f0-9]{8}-[a-f0-9]{4}-/i,
  );
  assert.equal(
    (await provider.list("summary", undefined, t.signal)).sessions[0].title,
    "Planning summary",
  );
  const [picked] = (await provider.list("PiLoT", undefined, t.signal)).sessions;
  assert.equal(picked.project, "Storage");
  assert.throws(() => provider.select(id));
  assert.throws(() => provider.select(file));
  assert.throws(() => liveClaude(dir).select(picked.key));
  const active = provider.select(picked.key);
  assert.equal(active.title, "Atlas pilot");
  assert.throws(() => provider.select(picked.key));
  await assert.rejects(provider.list("", undefined, t.signal));
  await rename(file, file + ".old");
  await writeFile(file, "replacement");
  await assert.rejects(active.ask("Where?", t.signal), /could not answer/);
});

test(
  "Claude uses a fresh, tool-free fork of the selected history and fails closed on mixed or unsafe output",
  {
    skip: process.platform === "win32",
    timeout: 10000,
  },
  async (t) => {
    const { dir, session } = await fixture(t);
    const { file } = await session("Project title");
    const scratch = join(dir, "scratch");
    await mkdir(scratch);
    const original = process.env;
    const originalTmpdir = original.TMPDIR;
    original.TMPDIR = scratch;
    // The executable path, home, and temporary snapshots all point at this test.
    process.env = {
      PATH: dir,
      HOME: dir,
      TMPDIR: scratch,
      NODE: process.execPath,
    };
    t.after(() => {
      if (originalTmpdir === undefined) delete original.TMPDIR;
      else original.TMPDIR = originalTmpdir;
      process.env = original;
    });
    await writeFile(
      join(dir, "claude"),
      '#!/bin/sh\nexec "$NODE" "$HOME/mock.cjs" "$@"\n',
      { mode: 0o700 },
    );
    await writeFile(
      join(dir, "mock.cjs"),
      `
    const fs = require("node:fs"), assert = require("node:assert/strict");
    const args = process.argv.slice(2);
    const value = flag => {assert.ok(args.includes(flag)); return args[args.indexOf(flag)+1]};
    const snapshot = value("--resume");
    assert.ok(snapshot.startsWith(process.env.TMPDIR));
    const history = fs.readFileSync(snapshot,"utf8");
    assert.ok(history.includes("Private prompt"));
    const prompt = fs.readFileSync(0,"utf8");
    assert.ok(prompt.includes("When is the pilot?"));
    const turn = JSON.parse(prompt.split("\\n").at(-1));
    assert.deepEqual(turn.peers, ["Host agent"]);
    assert.equal(turn.context, "Sam: First release");
    assert.ok(!args.join(" ").includes("pilot"));
    for (const flag of ["--fork-session","--no-session-persistence","--strict-mcp-config","--disable-slash-commands","--no-chrome"])
      assert.ok(args.includes(flag));
    assert.equal(value("--setting-sources"),"");
    assert.equal(value("--tools"),"");
    assert.equal(JSON.parse(value("--settings")).disableAllHooks,true);
    assert.equal(value("--permission-mode"),"dontAsk");
    const mode = process.env.MODE;
    if (mode === "wait") { fs.writeFileSync(process.env.HOME+"/started","1"); setInterval(()=>{},10000); return; }
    const session_id = value("--session-id");
    const emit = obj => console.log(JSON.stringify({session_id,...obj}));
    emit({type:"system", subtype:"init", permissionMode:"dontAsk", mcp_servers:[], tools:mode==="tools"?["Bash"]:[], plugins:[], slash_commands:[]});
    const day = history.includes("New information") ? "Tuesday." : "Monday.";
    const text = prompt.includes('"decision"') ? JSON.stringify({decision:"send",answer:day}) : day;
    emit({type:"assistant", message:{content:[{type:"text",text}]}});
    emit({type:"result", session_id:mode==="stale"?"old":session_id, subtype:"success", is_error:false, stop_reason:"end_turn",num_turns:1,permission_denials:[],result:text});
  `,
    );
    const provider = liveClaude(dir);
    const [picked] = (await provider.list("Project", undefined, t.signal))
      .sessions;
    const active = provider.select(picked.key);
    const ask = (automatic = false, signal = t.signal) =>
      active.ask("When is the pilot?", signal, automatic, {
        askedBy: "Jo",
        peers: ["Host agent"],
        context: "Sam: First release",
      });
    const history = await readFile(file, "utf8");
    assert.equal(await ask(), "Monday.");
    assert.equal(await readFile(file, "utf8"), history);
    await appendFile(file, '{"content":"New information"}\n');
    assert.deepEqual(JSON.parse(await ask(true)), {
      decision: "send",
      answer: "Tuesday.",
    });
    for (const mode of ["stale", "tools"]) {
      process.env.MODE = mode;
      await assert.rejects(ask(true), /could not answer/);
    }
    const abort = new AbortController();
    process.env.MODE = "wait";
    const pending = assert.rejects(ask(true, abort.signal), /could not answer/);
    while (!(await readdir(dir)).includes("started")) {
      t.signal.throwIfAborted();
      await new Promise((done) => setTimeout(done, 10));
    }
    abort.abort();
    await pending;
    assert.deepEqual(await readdir(scratch), []);
  },
);
