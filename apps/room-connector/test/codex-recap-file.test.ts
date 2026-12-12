import assert from "node:assert/strict";
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { CodexRecapFile } from "../src/codex-recap-file.js";

async function fixture(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "Room recap test "));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = join(home, ".paseo-rooms");
  return {
    home,
    root,
    folder: join(root, "recaps"),
    recap: new CodexRecapFile(home),
  };
}

const posix = { skip: process.platform === "win32" };

test(
  "Codex recaps atomically replace one private file per chat and clear only that file",
  posix,
  async (t) => {
    const { home, root, folder, recap } = await fixture(t);
    const path = await recap.write("Remote title / sensitive name");
    assert.equal(dirname(path), folder);
    assert.match(
      basename(path),
      /^codex-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\dZ-[a-f0-9-]+\.txt$/,
    );
    for (const dir of [root, folder])
      assert.equal((await lstat(dir)).mode & 0o777, 0o700);
    const original = await lstat(path);
    assert.equal(original.mode & 0o777, 0o600);
    const other = await new CodexRecapFile(home).write("Other chat");
    assert.equal(await recap.write("Latest résumé"), path);
    const current = await lstat(path);
    assert.notEqual(current.ino, original.ino);
    assert.equal(current.mode & 0o777, 0o600);
    assert.equal(current.nlink, 1);
    assert.equal(await readFile(path, "utf8"), "Latest résumé");
    await recap.clear();
    await recap.clear();
    assert.deepEqual(await readdir(folder), [basename(other)]);
    assert.equal(await readFile(other, "utf8"), "Other chat");
  },
);

for (const change of ["edited", "replaced", "symlink", "hard link"] as const) {
  test(
    `Codex refuses to update or delete a changed file (${change})`,
    posix,
    async (t) => {
      const { home, folder, recap } = await fixture(t);
      const path = await recap.write("First");
      const other = join(home, "other");
      await writeFile(other, "Owner", { mode: 0o600 });
      if (change === "edited") await writeFile(path, "Owner");
      if (change === "replaced") await rename(other, path);
      if (change === "symlink") {
        await unlink(path);
        await symlink(other, path);
      }
      if (change === "hard link") await link(path, join(home, "copy"));
      await assert.rejects(recap.write("Private data"), {
        message: "Cannot safely save the local Codex recap.",
      });
      await recap.clear();
      assert.deepEqual(await readdir(folder), [basename(path)]);
      assert.equal(
        await readFile(path, "utf8"),
        change === "hard link" ? "First" : "Owner",
      );
    },
  );
}

test(
  "Codex refuses linked or shared recovery folders before writing",
  posix,
  async (t) => {
    const { home, root, folder, recap } = await fixture(t);
    const elsewhere = join(home, "elsewhere");
    await mkdir(elsewhere, { mode: 0o700 });
    await symlink(elsewhere, root);
    await assert.rejects(recap.write("Private"));
    await unlink(root);
    await mkdir(root, { mode: 0o700 });
    await symlink(elsewhere, folder);
    await assert.rejects(recap.write("Private"));
    assert.deepEqual(await readdir(elsewhere), []);
    await unlink(folder);
    await mkdir(folder);
    await chmod(folder, 0o755);
    await assert.rejects(recap.write("Private"));
    assert.deepEqual(await readdir(folder), []);
  },
);
