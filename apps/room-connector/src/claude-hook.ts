import { deliverClaudeContext } from "./claude-context.js";

// Claude supplies the entire owner prompt on stdin. Never log, retain or echo
// it, including on failure. A missing recap must never block the prompt.
async function submit() {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 4 * 1024 * 1024) return;
    chunks.push(chunk);
  }
  const event = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const context = await deliverClaudeContext(__dirname, event);
  if (!context) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "UserPromptSubmit",
        additionalContext: context,
      },
    }),
  );
}

void submit().catch(() => {});
