import { spawn } from "node:child_process";

/** Only a locally generated, loopback panel URL ever reaches this launcher. */
export async function openOwnerBrowser(address: string): Promise<void> {
  const url = new URL(address);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || !url.hash)
    throw new Error("Cannot open room controls.");

  const [command, args] =
    process.platform === "win32"
      ? (["rundll32.exe", ["url.dll,FileProtocolHandler", address]] as const)
      : ([
          process.platform === "darwin" ? "open" : "xdg-open",
          [address],
        ] as const);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
    const fail = () =>
      reject(
        new Error(
          "Could not open room controls in a local browser. Use this connector on the computer running your desktop browser.",
        ),
      );
    // Some Linux launchers run in the foreground for the lifetime of the browser.
    const timer = setTimeout(() => {
      child.unref();
      resolve();
    }, 1800);
    child.once("error", () => {
      clearTimeout(timer);
      fail();
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else fail();
    });
  });
}
