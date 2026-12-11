import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { clearTimeout, setTimeout } from "node:timers";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import installed from "./release.json";
import { downloadRelease, latestRelease, type Release } from "./update-install";
import { updateRoomsRpc, updateStatusRpc } from "./update.shared";
import { roomRuntimeStarted } from "./runtime.server";

declare const __ROOMS_UPDATE_WORKER__: string;

async function activate(release: Release, data: Buffer) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "rooms-upgrade-"));
  try {
    await writeFile(path.join(cwd, "release.json"), JSON.stringify(release), {
      mode: 0o600,
    });
    await writeFile(path.join(cwd, "bundle.json"), data, { mode: 0o600 });
    await writeFile(path.join(cwd, "upgrade.cjs"), __ROOMS_UPDATE_WORKER__, {
      mode: 0o600,
    });
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ["upgrade.cjs", path.basename(cwd)],
        {
          cwd,
          detached: true,
          stdio: "ignore",
          env: {
            HOME: os.homedir(),
            PATH: process.env.PATH,
            ELECTRON_RUN_AS_NODE: "1",
            PASEO_HOME: process.env.PASEO_HOME,
            PASEO_CLI: process.env.PASEO_CLI,
          },
        },
      );
      child.once("error", reject);
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(new Error("Update failed.")),
      );
      child.unref();
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function isBusy() {
  if (!roomRuntimeStarted()) return false;
  const { hasActiveRoomConnections } =
    await import("../relay-web/src/secure-room.js");
  if (hasActiveRoomConnections()) return true;
  const { consultationRequest } =
    await import("../relay-web/src/consultation-manager.js");
  const result = await consultationRequest(
    "GET",
    ["api", "consultations"],
    null,
    "",
  );
  return (
    "consultations" in result &&
    !!result.consultations?.some((c) => c.status !== "disconnected")
  );
}

// The daemon owns the approved digest and the queue. Closing Share session
// must not discard an upgrade scheduled for after the last participant leaves.
export function registerUpdates(
  plugin: PluginServerContext,
  deps = {
    latest: latestRelease,
    download: downloadRelease,
    busy: isBusy,
    activate,
  },
) {
  let phase: "idle" | "waiting" | "installing" | "failed" | "unavailable" =
    "idle";
  let candidate: Release | undefined;
  let check: Promise<void> | undefined;
  let checkAfter = 0;
  let timer: NodeJS.Timeout | number | undefined;
  let disposed = false;
  let creating = 0;
  let activating = false;
  async function refresh() {
    try {
      candidate = await deps.latest();
      checkAfter = Date.now() + 60 * 60_000;
      phase = "idle";
    } catch {
      candidate = undefined;
      phase = "unavailable";
      checkAfter = Date.now() + 5 * 60_000;
    }
  }
  const busy = async () => (await deps.busy()) || creating > 0;
  plugin.handle(updateStatusRpc, async () => {
    if (
      Date.now() >= checkAfter &&
      (phase === "idle" || phase === "unavailable" || phase === "failed")
    ) {
      check ??= refresh().finally(() => {
        check = undefined;
      });
      await check;
    }
    return {
      installed: installed.version,
      phase,
      active: candidate ? await busy() : false,
      ...(candidate
        ? {
            release: {
              version: candidate.version,
              notes: candidate.notes,
              digest: candidate.digest,
            },
          }
        : {}),
    };
  });

  async function schedule(release: Release) {
    try {
      if (await busy()) {
        if (!disposed && phase === "waiting")
          timer = setTimeout(() => void schedule(release), 10_000);
        return;
      }
      if (disposed || phase !== "waiting") return;
      phase = "installing";
      const fresh = await deps.latest();
      if (
        fresh?.digest !== release.digest ||
        fresh.commit !== release.commit ||
        fresh.version !== release.version
      ) {
        candidate = fresh;
        throw new Error("Release changed.");
      }
      const data = await deps.download(release);
      if (disposed) return;
      if (await busy()) {
        phase = "waiting";
        timer = setTimeout(() => void schedule(release), 10_000);
        return;
      }
      activating = true;
      await deps.activate(release, data);
      phase = "idle";
    } catch {
      phase = "failed";
      checkAfter = Date.now() + 60_000;
    } finally {
      activating = false;
    }
  }
  plugin.handle(updateRoomsRpc, async ({ action, digest }) => {
    if (check || !candidate || candidate.digest !== digest)
      throw new Error("Check for updates again.");
    if (action === "cancel" && phase === "waiting") {
      clearTimeout(timer);
      phase = "idle";
    } else if (
      action === "upgrade" &&
      (phase === "idle" || phase === "failed")
    ) {
      phase = "waiting";
      void schedule(candidate);
    } else throw new Error("Update status changed.");
    return { ok: true as const };
  });
  return {
    async creatingLink<T>(create: () => Promise<T>) {
      if (activating)
        throw new Error("Paseo Rooms is updating. Try again shortly.");
      creating++;
      try {
        return await create();
      } finally {
        creating--;
      }
    },
    close() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}
