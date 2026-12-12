// The plugin runtime can return numeric timer handles instead of Node timers.
export function unref(timer: number | { unref?(): void }) {
  if (typeof timer === "object") timer.unref?.();
}
