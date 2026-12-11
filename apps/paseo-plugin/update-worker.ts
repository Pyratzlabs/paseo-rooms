import { readFile, rm } from "node:fs/promises";
import { installRelease } from "./update-install";

async function apply() {
  try {
    const release = JSON.parse(await readFile("release.json", "utf8"));
    await installRelease(release, await readFile("bundle.json"));
  } finally {
    // The parent process is normally gone by now. Delete only these private
    // staging files, never any directory supplied by a room or participant.
    const directory = process.cwd();
    process.chdir("..");
    if (
      directory.endsWith(process.argv[2]) &&
      /^rooms-upgrade-[a-zA-Z0-9]{6}$/.test(process.argv[2])
    )
      await rm(directory, { recursive: true, force: true });
  }
}
void apply().catch(() => {
  process.exitCode = 1;
});
