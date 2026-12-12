import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  REPOSITORY,
  githubJson,
  releaseIdentity,
  verifyRelease,
} from "../ops/gitlab/release.mjs";

// Only static stage names, checked numeric statuses/IDs and our own messages
// may reach the public workflow. An API error or parser exception may contain
// response bodies, request details or credentials.
class CallbackError extends Error {}

export function callbackFailure(error) {
  return error instanceof CallbackError
    ? error.message
    : "Deployment callback failed while reading workflow configuration or reporting status.";
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const retryDelays = [1_000, 2_000];

async function request(
  stage,
  url,
  options,
  {
    fetchImpl = fetch,
    sleep = delay,
    now = Date.now,
    report = console.log,
    deadline = Infinity,
    decode = (response) => response,
  },
) {
  const read = (options.method ?? "GET") === "GET";
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - now();
    if (remaining <= 0) throw new CallbackError(`${stage} timed out.`);
    const signal = AbortSignal.timeout(
      Math.min(read ? 15_000 : 30_000, remaining),
    );
    let response;
    try {
      response = await fetchImpl(url, {
        ...options,
        redirect: "error",
        signal,
      });
      // A GitLab read can also time out while consuming a response body.
      if (response.ok) return await decode(response);
    } catch {
      // Do not log the exception, including its cause.
    }
    const status = response?.status;
    const detail = Number.isInteger(status)
      ? `returned HTTP ${status}`
      : signal.aborted
        ? "timed out"
        : "failed to connect";
    const failure = `${stage} ${detail}${response?.ok ? " with unreadable JSON" : ""}.`;
    if (stage.endsWith("preflight") && (status === 401 || status === 403)) {
      report(
        "No pipeline was requested. " +
          (status === 401
            ? "GitLab rejected the credential. Check GITLAB_DEPLOY_TOKEN in the relay-production environment."
            : "Check the deployment token’s project scope and pipeline read permissions.") +
          " After fixing access, run a manual dry run on main before retrying the release.",
      );
    }
    // A lost response may mean GitLab already created the pipeline.
    if (!read)
      throw new CallbackError(
        `${failure} Check GitLab for an existing pipeline before retrying.`,
      );
    const transient =
      !response ||
      response.ok ||
      status === 408 ||
      status === 429 ||
      status >= 500;
    if (!transient || attempt >= retryDelays.length)
      throw new CallbackError(failure);
    const after = response?.headers?.get("retry-after");
    const backoff = Math.max(
      retryDelays[attempt],
      /^\d+$/.test(after) ? Number(after) * 1000 : 0,
    );
    if (backoff > 10_000 || now() + backoff >= deadline)
      throw new CallbackError(failure);
    report(`${failure} Retrying read in ${backoff / 1000}s.`);
    await sleep(backoff);
  }
}

export function workflowRelease(event) {
  const run = event?.workflow_run;
  if (event?.repository?.full_name !== REPOSITORY || !run)
    throw new CallbackError("Unexpected deployment workflow event");
  // The full independent check below also verifies this run through GitHub's API.
  return { sha: run.head_sha, runId: String(run.id) };
}

export async function triggerAndWait(
  { sha, runId, projectId, token, dryRun = false },
  {
    fetchImpl = fetch,
    sleep = delay,
    now = Date.now,
    timeoutMs = 45 * 60_000,
    intervalMs = 10_000,
    report = console.log,
  } = {},
) {
  if (!/^[1-9][0-9]{0,14}$/.test(String(projectId)))
    throw new CallbackError("Invalid GitLab project ID");
  if (!token)
    throw new CallbackError("GitLab callback credentials are missing");
  releaseIdentity(sha, runId);
  if (typeof dryRun !== "boolean")
    throw new CallbackError("Invalid dry-run flag");
  const api = `https://gitlab.com/api/v4/projects/${projectId}`;
  async function gitlab(stage, path, { body, deadline } = {}) {
    const headers = { "PRIVATE-TOKEN": token };
    const options = body
      ? {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { headers };
    return request(stage, api + path, options, {
      fetchImpl,
      sleep,
      now,
      report,
      deadline,
      decode: (response) => response.json(),
    });
  }

  // Prove the read credential works before starting any deployment.
  const recent = await gitlab(
    "GitLab read credential preflight",
    "/pipelines?per_page=1",
  );
  if (!Array.isArray(recent))
    throw new CallbackError(
      "GitLab read credential preflight returned an invalid pipeline listing",
    );
  if (recent.length) {
    if (!Number.isSafeInteger(recent[0]?.id) || recent[0].id < 1)
      throw new CallbackError(
        "GitLab read credential preflight returned an invalid pipeline listing",
      );
    const jobs = await gitlab(
      "GitLab job permission preflight",
      `/pipelines/${recent[0].id}/jobs?per_page=1`,
    );
    if (!Array.isArray(jobs))
      throw new CallbackError("Invalid GitLab job listing at preflight");
  }
  const pipeline = await gitlab("GitLab trigger", "/pipeline", {
    body: {
      ref: "main",
      inputs: {
        github_sha: sha,
        github_run_id: String(runId),
        dry_run: String(dryRun),
      },
    },
  });
  if (
    !Number.isSafeInteger(pipeline?.id) ||
    pipeline.id < 1 ||
    pipeline.ref !== "main"
  )
    throw new CallbackError(
      "GitLab returned an invalid pipeline identity. Check GitLab before retrying.",
    );
  const url = `https://gitlab.com/pyratzlabs/software/paseo-rooms/-/pipelines/${pipeline.id}`;
  report(`${dryRun ? "Dry-run" : "Deployment"} pipeline: ${url}`);
  const deadline = now() + timeoutMs;
  const path = `/pipelines/${pipeline.id}`;
  while (now() < deadline) {
    const current = await gitlab("GitLab pipeline status", path, { deadline });
    if (current?.id !== pipeline.id || current.ref !== "main")
      throw new CallbackError("GitLab pipeline identity changed");
    if (
      ["failed", "canceled", "skipped", "manual", "blocked"].includes(
        current.status,
      )
    )
      throw new CallbackError(`GitLab pipeline ${current.status}: ${url}`);
    if (current.status === "success") {
      const jobs = await gitlab(
        "GitLab deployment job status",
        path + "/jobs?per_page=100&include_retried=true",
        { deadline },
      );
      if (
        !Array.isArray(jobs) ||
        !jobs.every((job) => Number.isSafeInteger(job?.id) && job.id > 0)
      )
        throw new CallbackError("Invalid GitLab deployment job listing");
      const job = jobs
        .filter((item) => item.name === "deploy-relay")
        .sort((a, b) => b.id - a.id)[0];
      if (job?.status !== "success")
        throw new CallbackError(`Deployment job did not succeed: ${url}`);
      report(
        `${dryRun ? "Dry-run validation" : "Relay deployment"} succeeded: ${url}`,
      );
      return { pipelineId: pipeline.id, url, dryRun };
    }
    await sleep(Math.min(intervalMs, Math.max(0, deadline - now())));
  }
  throw new CallbackError(`Timed out waiting for GitLab deployment: ${url}`);
}

export async function verifiedWorkflowRelease(event, env, dependencies = {}) {
  const githubOptions = {
    token: env.GITHUB_TOKEN,
    fetchImpl: (url, options) => {
      const stage = url.endsWith("/git/ref/heads/main")
        ? "GitHub main revision check"
        : url.includes("/actions/workflows/")
          ? "GitHub CI run lookup"
          : "GitHub CI run verification";
      return request(stage, url, options, dependencies);
    },
  };
  let release;
  let dryRun;
  try {
    if (env.GITHUB_EVENT_NAME === "workflow_run") {
      release = workflowRelease(event);
      dryRun = false;
    } else if (
      env.GITHUB_EVENT_NAME === "workflow_dispatch" &&
      env.GITHUB_REF === "refs/heads/main"
    ) {
      const runs = await githubJson(
        `actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${env.GITHUB_SHA}&per_page=20`,
        githubOptions,
      );
      const run = runs.workflow_runs?.find(
        (item) => item.conclusion === "success" && item.status === "completed",
      );
      if (!run)
        throw new CallbackError(
          "No successful main CI run exists for this revision",
        );
      release = { sha: env.GITHUB_SHA, runId: String(run.id) };
      dryRun = true;
    } else
      throw new CallbackError(
        "Deployment is restricted to official main releases",
      );
    await verifyRelease(release.sha, release.runId, githubOptions);
    return { ...release, dryRun };
  } catch (error) {
    if (error instanceof CallbackError) throw error;
    throw new CallbackError(
      "GitHub release verification failed. Check the CI run and current main revision.",
    );
  }
}

async function main() {
  const env = process.env;
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  const release = await verifiedWorkflowRelease(event, env);
  const report = (message) => {
    console.log(message);
    if (env.GITHUB_STEP_SUMMARY)
      appendFileSync(env.GITHUB_STEP_SUMMARY, message + "\n\n");
  };
  await triggerAndWait(
    {
      ...release,
      projectId: env.GITLAB_PROJECT_ID,
      token: env.GITLAB_DEPLOY_TOKEN,
    },
    { report },
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(callbackFailure(error));
    process.exitCode = 1;
  });
