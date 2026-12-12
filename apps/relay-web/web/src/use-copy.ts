import { useEffect, useState } from "react";

export function useCopy() {
  const [status, setStatus] = useState<"idle" | "copying" | "done" | "manual">(
    "idle",
  );
  useEffect(() => {
    if (status !== "done") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1800);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy(value: string) {
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(value);
      setStatus("done");
      return true;
    } catch {
      setStatus("manual");
      return false;
    }
  }
  return { status, copy, copied: () => setStatus("done") };
}
