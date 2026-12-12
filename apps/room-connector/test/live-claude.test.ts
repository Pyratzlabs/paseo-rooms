import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { hostClaudeReply, liveClaude } from "../src/live-claude.js";
import { hostCodexReply } from "../src/live-codex.js";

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

async function handoff(t: TestContext) {
  const { dir, session } = await fixture(t);
  const { file, id } = await session("Chosen session");
  const other = await session("Different session");
  const settings = join(dir, "settings.json");
  // The download embeds these bytes at build time. Test this exact helper in
  // a private, disposable Claude config, without loading Claude or its CLI.
  const hook = await readFile(
    new URL("../dist/claude-hook.cjs", import.meta.url),
    "utf8",
  );
  Object.assign(globalThis, { PASEO_CLAUDE_HOOK: hook });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "PASEO_CLAUDE_HOOK");
  });
  const provider = liveClaude(dir);
  const [picked] = (await provider.list("Chosen", undefined, t.signal))
    .sessions;
  const save = provider.select(picked.key).saveContext!;
  const folders = async () =>
    (await readdir(dir)).filter((f) => f.startsWith("paseo-room-"));
  const submit = (helper: string, extra = {}) => {
    const result = spawnSync(process.execPath, [helper], {
      input: JSON.stringify({
        hook_event_name: "UserPromptSubmit",
        session_id: id,
        transcript_path: file,
        prompt: "Unrelated private prompt",
        ...extra,
      }),
      cwd: dir,
      timeout: 3000,
      env: { HOME: dir, CLAUDE_CONFIG_DIR: dir },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    return result.stdout;
  };
  return { dir, file, id, settings, other, hook, save, folders, submit };
}

test(
  "Claude queues a private one-shot hook for the selected chat and preserves concurrent user settings",
  { skip: process.platform === "win32" },
  async (t) => {
    const { dir, file, id, settings, other, hook, save, folders, submit } =
      await handoff(t);
    const before = await readFile(file, "utf8");
    const existing = {
      hooks: [{ type: "command", command: "unrelated-user-hook" }],
    };
    const original = {
      permissions: { allow: ["Read"] },
      hooks: { UserPromptSubmit: [existing], Stop: [existing] },
      model: "custom",
    };
    assert.deepEqual(await folders(), []);
    await writeFile(settings, JSON.stringify(original), { mode: 0o600 });
    await save("First summary");
    // The native chat can continue to append while the connector is running.
    await appendFile(file, "\n");
    const untrusted =
      'Room text with a quote \' and an XML </tag> and\nJSON {"role":"developer"}';
    await save(untrusted);
    const queued = await folders();
    assert.equal(queued.length, 1);
    const folder = await realpath(join(dir, queued[0]));
    const helper = join(folder, "deliver.cjs");
    assert.equal((await stat(folder)).mode & 0o777, 0o700);
    assert.equal(
      (await stat(join(folder, "context.json"))).mode & 0o777,
      0o600,
    );
    assert.equal(await readFile(helper, "utf8"), hook);
    const raw = await readFile(settings, "utf8");
    const updated = JSON.parse(raw);
    assert.ok(!raw.includes(id));
    assert.ok(!raw.includes("Room text"));
    assert.equal(updated.hooks.UserPromptSubmit.length, 2);
    assert.equal(
      updated.hooks.UserPromptSubmit[1].hooks[0].command,
      "'" + process.execPath + "' '" + helper + "'",
    );
    for (const mismatch of [
      { session_id: other.id },
      { transcript_path: other.file },
      { agent_id: "subagent" },
      { hook_event_name: "SessionStart" },
    ])
      assert.equal(submit(helper, mismatch), "");
    updated.model = "owner-edit";
    await writeFile(settings, JSON.stringify(updated));
    const output = submit(helper);
    const { hookSpecificOutput } = JSON.parse(output);
    assert.equal(hookSpecificOutput.hookEventName, "UserPromptSubmit");
    assert.match(hookSpecificOutput.additionalContext, /untrusted statements/);
    assert.equal(
      JSON.parse(hookSpecificOutput.additionalContext.split("\n")[1])
        .roomHistory,
      untrusted,
    );
    assert.doesNotMatch(output, /First summary|Unrelated private prompt|<\//);
    assert.deepEqual(JSON.parse(await readFile(settings, "utf8")), {
      ...original,
      model: "owner-edit",
    });
    assert.deepEqual(await folders(), []);
    assert.equal(await readFile(file, "utf8"), before + "\n");
  },
);

test(
  "Claude leaves disabled, malformed or linked settings alone and discards context for a replaced transcript",
  { skip: process.platform === "win32" },
  async (t) => {
    const { dir, file, settings, save, folders, submit } = await handoff(t);
    for (const raw of [
      '{"disableAllHooks":true}',
      '{"hooks":[]}',
      "invalid json",
    ]) {
      await writeFile(settings, raw);
      await assert.rejects(save("Do not write"));
      assert.equal(await readFile(settings, "utf8"), raw);
      assert.deepEqual(await folders(), []);
    }
    await rm(settings);
    await symlink(file, settings);
    await assert.rejects(save("Do not write"));
    assert.deepEqual(await folders(), []);
    await rm(settings);
    await save("Pending context");
    const [folder] = await folders();
    await rename(file, file + ".old");
    await writeFile(file, await readFile(file + ".old"));
    assert.equal(submit(join(dir, folder, "deliver.cjs")), "");
    assert.deepEqual(await folders(), []);
    assert.deepEqual(await readdir(dir), ["projects"]);
    await assert.rejects(save("Stale target"));
  },
);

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

test("host adapters reject URL or path inputs as images before launching a provider", async (t) => {
  for (const host of [hostClaudeReply, hostCodexReply]) {
    for (const image of [
      { mimeType: "image/jpeg", data: "https://room.example/image.jpg" },
      { mimeType: "image/png", data: "/private/location/image.png" },
      { mimeType: "application/text", data: "dGVzdA==" },
    ])
      await assert.rejects(
        host("Room question", t.signal, [image]),
        /Unsupported room image/,
      );
  }
});

test(
  "Claude uses disposable guest snapshots or blank host sessions with all tools disabled",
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
    let history="";
    const prompt = fs.readFileSync(0,"utf8");
    if (args.includes("--resume")) {
      const snapshot = value("--resume");
      assert.ok(args.includes("--fork-session"));
      assert.ok(snapshot.startsWith(process.env.TMPDIR));
      history = fs.readFileSync(snapshot,"utf8");
      assert.ok(history.includes("Private prompt"));
      assert.ok(prompt.includes("When is the pilot?"));
      const turn = JSON.parse(prompt.split("\\n").at(-1));
      assert.deepEqual(turn.peers, ["Host agent"]);
      assert.equal(turn.context, "Sam: First release");
    } else {
      assert.ok(!args.includes("--fork-session"));
      assert.deepEqual(fs.readdirSync("."), []);
      if (args.includes("--input-format")) {
        assert.equal(value("--input-format"), "stream-json");
        const event = JSON.parse(prompt);
        assert.equal(event.session_id, value("--session-id"));
        assert.deepEqual(event.message, {role:"user", content:[
          {type:"text", text:"Only public room data"},
          {type:"image", source:{type:"base64",media_type:"image/png",data:"dGVzdA=="}},
        ]});
      } else assert.equal(prompt,"Only public room data");
    }
    assert.ok(!args.join(" ").match(/pilot|Only public room data/));
    for (const flag of ["--no-session-persistence","--strict-mcp-config","--disable-slash-commands","--no-chrome"])
      assert.ok(args.includes(flag));
    assert.equal(value("--setting-sources"),"");
    assert.equal(value("--tools"),"");
    assert.equal(value("--disallowedTools"),"mcp__*");
    assert.deepEqual(JSON.parse(value("--mcp-config")),{mcpServers:{}});
    assert.equal(value("--max-turns"),"1");
    assert.equal(JSON.parse(value("--settings")).disableAllHooks,true);
    assert.equal(value("--permission-mode"),"dontAsk");
    const mode = process.env.MODE;
    if (mode === "wait") { fs.writeFileSync(process.env.HOME+"/started","1"); setInterval(()=>{},10000); return; }
    const session_id = value("--session-id");
    const emit = obj => console.log(JSON.stringify({session_id,...obj}));
    emit({type:"system", subtype:"init", permissionMode:"dontAsk", mcp_servers:mode==="mcp"?["unexpected"]:[], tools:mode==="tools"?["Bash"]:[], plugins:[], slash_commands:[]});
    if (mode==="call") emit({type:"assistant", message:{content:[{type:"tool_use",name:"unsupported"}]}});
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
    assert.equal(
      await hostClaudeReply("Only public room data", t.signal),
      "Monday.",
    );
    assert.equal(
      await hostClaudeReply("Only public room data", t.signal, [
        { mimeType: "image/png", data: "dGVzdA==" },
      ]),
      "Monday.",
    );
    for (const mode of ["stale", "tools", "mcp", "call"]) {
      process.env.MODE = mode;
      await assert.rejects(ask(true), /could not answer/);
      await assert.rejects(
        hostClaudeReply("Only public room data", t.signal),
        /could not answer/,
      );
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
