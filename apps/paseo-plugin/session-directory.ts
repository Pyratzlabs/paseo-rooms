import type { PaseoApi } from "@getpaseo/client";

export interface SourceSession {
  id: string;
  title: string;
  provider: string;
}
export interface SourceWorkspace {
  id: string;
  title: string;
  project: string;
  projectId: string;
  branch: string;
  review: string;
  sessions: SourceSession[];
}

async function allPages<T>(
  load: (cursor?: string) => Promise<{
    entries: T[];
    pageInfo: { hasMore: boolean; nextCursor?: string | null };
  }>,
) {
  const values: T[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await load(cursor);
    values.push(...page.entries);
    if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) break;
    cursor = page.pageInfo.nextCursor;
    if (cursors.has(cursor))
      throw new Error("The session directory changed. Please refresh it.");
    cursors.add(cursor);
  } while (true);
  return values;
}

/** Built from the selected host's local directory. Only display metadata reaches the picker. */
export async function sessionDirectory(
  paseo: Pick<PaseoApi, "workspaces" | "agents">,
): Promise<SourceWorkspace[]> {
  const [workspaces, agents] = await Promise.all([
    allPages((cursor) =>
      paseo.workspaces.list({
        page: { limit: 100, cursor },
        sort: [{ key: "activity_at", direction: "desc" }],
      }),
    ),
    allPages((cursor) =>
      paseo.agents.list({
        page: { limit: 100, cursor },
        filter: {
          includeArchived: false,
          includeInternal: false,
          includeBackground: false,
        },
      }),
    ),
  ]);
  const available = workspaces.filter(
    (w) => !w.internal && !w.background && !w.archivingAt,
  );
  // Older session records can identify their checkout only by working directory.
  // If two workspaces share a path, require an explicit workspaceId.
  const pathToWorkspace = new Map<string, string | null>();
  for (const w of available) {
    const path = w.workspaceDirectory || w.project?.checkout.cwd;
    if (path)
      pathToWorkspace.set(path, pathToWorkspace.has(path) ? null : w.id);
  }
  const sessions = new Map<string, SourceSession[]>();
  for (const { agent } of agents) {
    if (agent.archivedAt || agent.internal || agent.background) continue;
    const workspaceId = agent.workspaceId || pathToWorkspace.get(agent.cwd);
    if (!workspaceId) continue;
    const list = sessions.get(workspaceId) ?? [];
    list.push({
      id: agent.id,
      title: agent.title?.trim() || "Untitled session",
      provider: agent.provider,
    });
    sessions.set(workspaceId, list);
  }
  return available
    .filter((w) => sessions.has(w.id))
    .sort((a, b) => Number(Boolean(b.pinnedAt)) - Number(Boolean(a.pinnedAt)))
    .map((w) => {
      const pr = w.githubRuntime?.pullRequest;
      const number =
        pr?.number ??
        pr?.url.match(/\/(?:pulls?|merge_requests)\/(\d+)(?:[/?#]|$)/u)?.[1];
      const checks =
        pr?.checksStatus === "success" ? "passed" : pr?.checksStatus;
      const review = number
        ? [
            `#${number}`,
            pr?.isMerged ? "Merged" : pr?.state,
            checks === "none" ? null : checks,
          ]
            .filter(Boolean)
            .join(" · ")
        : "";
      return {
        id: w.id,
        title: w.title?.trim() || w.name,
        project: w.projectCustomName || w.projectDisplayName,
        projectId: w.projectId,
        branch: w.gitRuntime?.currentBranch || w.branch || "",
        review,
        sessions: sessions.get(w.id)!,
      };
    });
}

export interface WorkspaceMatch extends SourceWorkspace {
  matchingSessions?: SourceSession[];
}

export function matchWorkspaces(
  directory: SourceWorkspace[],
  query: string,
): WorkspaceMatch[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return directory.flatMap((w): WorkspaceMatch[] => {
    const workspaceText = [w.project, w.title, w.branch, w.review]
      .join(" ")
      .toLowerCase();
    const remaining = words.filter((word) => !workspaceText.includes(word));
    if (!remaining.length) return [w];
    const matchingSessions = w.sessions.filter((s) =>
      remaining.every((word) => s.title.toLowerCase().includes(word)),
    );
    return matchingSessions.length ? [{ ...w, matchingSessions }] : [];
  });
}
