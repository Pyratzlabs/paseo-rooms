import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { MAX_ROOM_NOTES } from "../../relay-web/shared/room-brief.js";
import { roomFacts } from "../../relay-web/shared/room-context.js";

// A single, locally configured room document. Neither an MCP call nor an
// incoming question can select a path or fetch its contents.
export function projectSource(file: string | undefined) {
  if (!file || !path.isAbsolute(file) || !/\.(?:txt|md)$/iu.test(file)) return;
  const name = path.basename(file);
  const maxBytes = MAX_ROOM_NOTES * 4;
  let directory: string | undefined;
  return {
    name,
    async read() {
      const folder = await realpath(path.dirname(file));
      if (directory && directory !== folder)
        throw new Error("Project folder changed.");
      directory = folder;
      const canonical = path.join(folder, name);
      if ((await realpath(canonical)) !== canonical)
        throw new Error("Expected a regular notes file.");
      const handle = await open(
        canonical,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const before = await handle.stat();
        if (
          !before.isFile() ||
          before.nlink !== 1 ||
          !before.size ||
          before.size > maxBytes
        )
          throw new Error("Check file type and size.");
        const data = Buffer.alloc(before.size + 1);
        const { bytesRead } = await handle.read(data, 0, data.length, 0);
        const after = await handle.stat();
        if (
          bytesRead !== before.size ||
          before.mtimeMs !== after.mtimeMs ||
          before.size !== after.size
        )
          throw new Error("File changed during read.");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(
          data.subarray(0, bytesRead),
        );
        if (!roomFacts(text).length) throw new Error("Check the room facts.");
        return text;
      } finally {
        await handle.close();
      }
    },
  };
}
