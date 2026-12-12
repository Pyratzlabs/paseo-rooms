import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type BigIntStats,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const unsafe = () => new Error("Cannot safely save the local Codex recap.");
const digest = (text: string | Buffer) =>
  createHash("sha256").update(text).digest("hex");

// Each selected chat gets a single private recovery file. Keep its identity
// in this process only. No directory scan on startup or cleanup.
export class CodexRecapFile {
  private readonly root: string;
  private readonly folder: string;
  private readonly path: string;
  private previous?: { file: BigIntStats; hash: string };

  constructor(home = homedir()) {
    this.root = resolve(home, ".paseo-rooms");
    this.folder = join(this.root, "recaps");
    const time = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
    this.path = join(this.folder, `codex-${time}Z-${randomUUID()}.txt`);
  }

  private checkDirectories(create: boolean) {
    const home = lstatSync(resolve(this.root, ".."));
    if (
      !home.isDirectory() ||
      home.uid !== process.getuid?.() ||
      home.mode & 0o022
    )
      throw unsafe();
    for (const dir of [this.root, this.folder]) {
      if (create) mkdirSync(dir, { mode: 0o700, recursive: true });
      const info = lstatSync(dir);
      if (
        !info.isDirectory() ||
        info.uid !== home.uid ||
        (info.mode & 0o777) !== 0o700
      )
        throw unsafe();
    }
  }

  private unchanged() {
    if (!this.previous) return false;
    const { file, hash } = this.previous;
    const now = lstatSync(this.path, { bigint: true, throwIfNoEntry: false });
    if (
      !now?.isFile() ||
      now.nlink !== 1n ||
      now.ino !== file.ino ||
      now.dev !== file.dev ||
      now.ctimeNs !== file.ctimeNs ||
      now.size !== file.size ||
      (now.mode & 0o777n) !== 0o600n
    )
      return false;
    // Same-size edits can share a timestamp on some filesystems.
    const fd = openSync(
      this.path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const current = fstatSync(fd, { bigint: true });
      return (
        current.ino === file.ino &&
        current.dev === file.dev &&
        current.size === file.size &&
        digest(readFileSync(fd)) === hash
      );
    } finally {
      closeSync(fd);
    }
  }

  async write(text: string): Promise<string> {
    this.checkDirectories(true);
    const temp = join(this.folder, `.${randomUUID()}.tmp`);
    const fd = openSync(temp, "wx", 0o600);
    let staged = true;
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
      if (this.previous) {
        if (!this.unchanged()) throw unsafe();
        renameSync(temp, this.path);
      } else {
        // Publish the completed file only if the name is still unused.
        linkSync(temp, this.path);
        unlinkSync(temp);
      }
      staged = false;
      this.previous = {
        file: fstatSync(fd, { bigint: true }),
        hash: digest(text),
      };
      return this.path;
    } finally {
      closeSync(fd);
      if (staged) unlinkSync(temp);
    }
  }

  async clear(): Promise<void> {
    if (!this.previous) return;
    try {
      this.checkDirectories(false);
      if (this.unchanged()) unlinkSync(this.path);
      this.previous = undefined;
    } catch {
      // The owner may have moved the recovery folder or changed its access.
    }
  }
}
