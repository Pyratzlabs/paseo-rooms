import assert from "node:assert/strict";
import test from "node:test";
import { matchWorkspaces, sessionDirectory } from "../session-directory.ts";

test("the selected host's paged workspace and session lists use sidebar titles and searchable review numbers", async () => {
  const workspace = (id, title, more = {}) => ({
    id,
    title,
    name: "branch-name",
    projectId: "payments",
    projectDisplayName: "backend",
    ...more,
  });
  const agent = (id, workspaceId, title, more = {}) => ({
    agent: { id, workspaceId, title, provider: "codex", ...more },
  });
  function pages(first, second) {
    return {
      async list({ page }) {
        return page.cursor
          ? { entries: second, pageInfo: { hasMore: false, nextCursor: null } }
          : { entries: first, pageInfo: { hasMore: true, nextCursor: "p2" } };
      },
    };
  }
  const found = await sessionDirectory({
    workspaces: pages(
      [
        workspace("first", "New Credit system", {
          workspaceDirectory: "/synthetic/credits",
          githubRuntime: {
            pullRequest: {
              url: "https://gitlab.example/team/backend/-/merge_requests/1027",
              isMerged: true,
              checksStatus: "success",
            },
          },
        }),
      ],
      [
        workspace("second", "Payments", { pinnedAt: "2026-01-01" }),
        workspace("third", "Private helper", { internal: true }),
      ],
    ),
    agents: pages(
      [
        agent("a", "first", "Tax decision"),
        agent("b", undefined, "Billing heuristic", {
          cwd: "/synthetic/credits",
        }),
      ],
      [
        agent("c", "second", "Shipping"),
        agent("d", "first", "Hidden", { background: true }),
        agent("e", "third", "Secret search token"),
      ],
    ),
  });
  assert.deepEqual(
    found.map((r) => r.title),
    ["Payments", "New Credit system"],
  );
  assert.deepEqual(
    matchWorkspaces(found, "BACKEND 1027").map((r) => r.id),
    ["first"],
  );
  assert.deepEqual(
    matchWorkspaces(found, "billing credit").map((r) => r.id),
    ["first"],
  );
  assert.deepEqual(matchWorkspaces(found, "secret"), []);
  assert.deepEqual(
    matchWorkspaces(found, "billing credit")[0].matchingSessions.map(
      (s) => s.id,
    ),
    ["b"],
  );
  assert.equal(found[1].review, "#1027 · Merged · passed");
  assert.deepEqual(
    found[1].sessions.map((s) => s.id),
    ["a", "b"],
  );
});
