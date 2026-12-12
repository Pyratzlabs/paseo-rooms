import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

type Source = { file: string; inode: number; device: number };
type Pending = Source & {
  text: string;
  command: string;
  createdSettings: boolean;
  createdHooks: boolean;
  createdEvent: boolean;
};
type Settings = {
  disableAllHooks?: boolean;
  hooks?: { UserPromptSubmit?: unknown[] };
};
const privateFile = { mode: 0o600, flag: "wx" };
const invalid = () => new Error("Cannot safely update Claude Code hooks.");

function checkDirectory(dir: string) {
  const stat = lstatSync(dir);
  if (
    !stat.isDirectory() ||
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o022 ||
    realpathSync(dir) !== dir
  )
    throw invalid();
}

function snapshot(path: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  if (
    !stat.isFile() ||
    stat.uid !== process.getuid?.() ||
    stat.mode & 0o022 ||
    !(stat.mode & 0o200) ||
    stat.nlink !== 1 ||
    stat.size > 2 * 1024 * 1024
  )
    throw invalid();
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const current = fstatSync(fd);
    if (current.ino !== stat.ino || current.dev !== stat.dev) throw invalid();
    return {
      raw: readFileSync(fd, "utf8"),
      mode: stat.mode & 0o777,
      inode: stat.ino,
    };
  } finally {
    closeSync(fd);
  }
}

// Serialize concurrent connectors and hooks, reread user edits at cleanup,
// and refuse to replace a file changed while preparing the atomic update.
async function updateSettings(
  config: string,
  edit: (settings: Settings, exists: boolean) => "update" | "remove" | "skip",
) {
  checkDirectory(config);
  const lock = join(config, ".paseo-hook-lock");
  for (let attempt = 0; ; ++attempt) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 20)
        throw error;
      await wait(25);
    }
  }
  const path = join(config, "settings.json");
  const temp = join(lock, "settings.json");
  try {
    const before = snapshot(path);
    const settings: Settings = JSON.parse(before?.raw ?? "{}");
    const hooks = settings?.hooks;
    if (
      !settings ||
      typeof settings !== "object" ||
      Array.isArray(settings) ||
      (hooks !== undefined &&
        (!hooks || typeof hooks !== "object" || Array.isArray(hooks))) ||
      (hooks?.UserPromptSubmit !== undefined &&
        !Array.isArray(hooks.UserPromptSubmit))
    )
      throw invalid();
    const op = edit(settings, !!before);
    if (op === "skip") return;
    if (op === "update") {
      const body = JSON.stringify(settings, null, 2) + "\n";
      if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw invalid();
      writeFileSync(temp, body, {
        ...privateFile,
        mode: before?.mode ?? 0o600,
      });
    }
    const current = snapshot(path);
    if (
      current?.inode !== before?.inode ||
      current?.raw !== before?.raw ||
      current?.mode !== before?.mode
    )
      throw invalid();
    if (op === "remove") unlinkSync(path);
    else if (!before) linkSync(temp, path);
    else renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
    rmdirSync(lock);
  }
}

const script = "deliver.cjs";
const data = "context.json";
const registration = (command: string) => ({
  hooks: [{ type: "command", timeout: 5, command }],
});
const lookup = (list: unknown[], command: string) => {
  const expected = registration(command);
  return list.findIndex((entry) => isDeepStrictEqual(entry, expected));
};

function cleanup(folder: string) {
  rmSync(join(folder, data), { force: true });
  rmSync(join(folder, script), { force: true });
  rmdirSync(folder);
}

// This command has only two locally determined paths. No transcript path,
// conversation content, owner name or prompt ever appears in a shell command.
function quote(path: string) {
  if (/[\u0000-\u001f\u007f$]/.test(path)) throw invalid();
  return "'" + path.replaceAll("'", "'\\''") + "'";
}

export async function queueClaudeContext(
  config: string,
  { file, inode, device }: Source,
  text: string,
  hook: string,
  previous?: string,
) {
  if (
    process.platform === "win32" ||
    dirname(dirname(file)) !== join(config, "projects")
  )
    throw invalid();
  checkDirectory(config);
  // The host may close the room after an earlier manual save. Replace the
  // pending local recap for this selection rather than registering it twice.
  if (previous && dirname(previous) === config) {
    let replaced = false;
    await updateSettings(config, (settings) => {
      if (!lstatSync(previous, { throwIfNoEntry: false })) return "skip";
      checkDirectory(previous);
      const path = join(previous, data);
      const saved = snapshot(path);
      if (!saved) return "skip";
      const pending: Pending = JSON.parse(saved.raw);
      if (
        settings.disableAllHooks ||
        pending.file !== file ||
        pending.inode !== inode ||
        pending.device !== device ||
        lookup(settings.hooks?.UserPromptSubmit ?? [], pending.command) < 0
      )
        throw invalid();
      const temp = join(previous, "next.json");
      writeFileSync(temp, JSON.stringify({ ...pending, text }), privateFile);
      renameSync(temp, path);
      replaced = true;
      return "skip";
    });
    if (replaced) return previous;
  }
  const folder = mkdtempSync(join(config, "paseo-room-"));
  try {
    const helper = join(folder, script);
    const command = quote(process.execPath) + " " + quote(helper);
    writeFileSync(helper, hook, privateFile);
    await updateSettings(config, (settings, exists) => {
      if (settings.disableAllHooks) throw invalid();
      const pending: Pending = {
        file,
        inode,
        device,
        text,
        command,
        createdSettings: !exists,
        createdHooks: !settings.hooks,
        createdEvent: !settings.hooks?.UserPromptSubmit,
      };
      writeFileSync(join(folder, data), JSON.stringify(pending), privateFile);
      settings.hooks ??= {};
      settings.hooks.UserPromptSubmit ??= [];
      settings.hooks.UserPromptSubmit.push(registration(command));
      return "update";
    });
    return folder;
  } catch (error) {
    cleanup(folder);
    throw error;
  }
}

export async function deliverClaudeContext(
  folder: string,
  event: Record<string, unknown>,
) {
  if (
    event?.hook_event_name !== "UserPromptSubmit" ||
    typeof event.transcript_path !== "string" ||
    event.agent_id ||
    event.agent_type
  )
    return;
  checkDirectory(folder);
  const file = join(folder, data);
  const pending: Pending = JSON.parse(snapshot(file)?.raw ?? "");
  if (
    event.session_id !== basename(pending.file, ".jsonl") ||
    realpathSync(event.transcript_path) !== pending.file
  )
    return;
  let context: string | undefined;
  await updateSettings(dirname(folder), (settings) => {
    const hooks = settings.hooks;
    const list = hooks?.UserPromptSubmit;
    if (!hooks || !list) return "skip";
    const index = lookup(list, pending.command);
    if (index < 0) return "skip";
    // Removing only our own registration under the lock claims delivery
    // once, including when two copies of the chat submit at the same time.
    const current: Pending = JSON.parse(snapshot(file)?.raw ?? "");
    const stat = lstatSync(pending.file);
    if (
      !settings.disableAllHooks &&
      current.file === pending.file &&
      current.command === pending.command &&
      stat.isFile() &&
      stat.nlink === 1 &&
      stat.dev === pending.device &&
      stat.ino === pending.inode
    )
      context = current.text;
    list.splice(index, 1);
    if (pending.createdEvent && !list.length) delete hooks.UserPromptSubmit;
    if (pending.createdHooks && !Object.keys(hooks).length)
      delete settings.hooks;
    return pending.createdSettings && !Object.keys(settings).length
      ? "remove"
      : "update";
  });
  try {
    cleanup(folder);
  } catch {
    // Another copy of this hook may have finished removing its files.
  }
  return context;
}
