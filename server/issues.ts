/// <reference types="node" />
import type { PluginAttachmentSearchPayload, RpcInput, RpcOutput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import { realpath } from "node:fs/promises";
import { URLSearchParams } from "node:url";
import type {
  getIssueRpc,
  listIssuesRpc,
  matchProjectsRpc,
  searchAttachmentsRpc,
  updateIssueRpc,
} from "../shared/gitlab";
import { encodeProject, GlabError, glabApi, toIssue, type GitLabIssue, type GitLabNote } from "./glab";
import { parseIssueReference, parseIssueUrl, parseRemoteUrl, type GitLabRemote } from "./remote";

interface GitLabLabel {
  name: string;
  color?: string | null;
  priority?: number | null;
}

export interface ResolvedSettings {
  host: string;
  glabPath: string;
}

const PAGE_SIZE = 50;

async function readRemote(directory: string): Promise<GitLabRemote> {
  const remoteUrl = await gitOutput(directory, ["remote", "get-url", "origin"]).catch(async () => {
    const remotes = (await gitOutput(directory, ["remote"])).split("\n").filter(Boolean);
    if (!remotes.length) throw new GlabError("other", "This workspace has no Git remote.");
    return gitOutput(directory, ["remote", "get-url", remotes[0]]);
  });
  const remote = parseRemoteUrl(remoteUrl);
  if (!remote)
    throw new GlabError("other", `Cannot read a GitLab project from the remote "${remoteUrl}".`);
  if (/(^|\.)github\.com$|(^|\.)bitbucket\.org$/.test(remote.host)) {
    throw new GlabError("other", `This workspace's remote is on ${remote.host}, not GitLab.`);
  }
  return remote;
}

async function gitOutput(directory: string, args: string[]): Promise<string> {
  const { stdout } = await execCommand("git", ["-C", directory, ...args], { timeout: 10_000 });
  return stdout.trim();
}

function query(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  return search.toString();
}

function failure(error: unknown, host: string) {
  if (error instanceof GlabError && error.kind === "auth") {
    return { status: "needs_login" as const, host: error.host ?? host, message: error.message };
  }
  if (error instanceof GlabError && error.kind === "missing") {
    return { status: "glab_missing" as const, message: error.message };
  }
  return { status: "error" as const, message: error instanceof Error ? error.message : String(error) };
}

/** One issue with its discussion, for the detail view. System notes are left out. */
export async function getIssue(
  { host, project, iid }: RpcInput<typeof getIssueRpc>,
  settings: ResolvedSettings,
): Promise<RpcOutput<typeof getIssueRpc>> {
  try {
    const base = `projects/${encodeProject(project)}/issues/${iid}`;
    const [raw, notes] = await Promise.all([
      glabApi<GitLabIssue>(host, base, settings.glabPath),
      glabApi<GitLabNote[]>(
        host,
        `${base}/notes?${query({ sort: "asc", order_by: "created_at", per_page: 100 })}`,
        settings.glabPath,
      ),
    ]);
    return {
      status: "ok",
      issue: toIssue(host, raw),
      comments: notes
        .filter((note) => !note.system)
        .map((note) => ({
          id: note.id,
          author: note.author?.username ?? "unknown",
          body: note.body,
          createdAt: note.created_at,
        })),
    };
  } catch (error) {
    return failure(error, host);
  }
}

function writeFailure(error: unknown, host: string) {
  if (error instanceof GlabError && error.kind === "forbidden") {
    return { status: "forbidden" as const, host: error.host ?? host, message: error.message };
  }
  return failure(error, host);
}

/** Applies one board or detail change. Usernames and milestone titles become GitLab IDs here. */
export async function updateIssue(
  { target, patch }: RpcInput<typeof updateIssueRpc>,
  settings: ResolvedSettings,
): Promise<RpcOutput<typeof updateIssueRpc>> {
  const { host, project, iid } = target;
  try {
    const projectPath = `projects/${encodeProject(project)}`;
    const fields: Record<string, string> = {};
    if (patch.addLabels?.length) fields.add_labels = patch.addLabels.join(",");
    if (patch.removeLabels?.length) fields.remove_labels = patch.removeLabels.join(",");
    if (patch.state) fields.state_event = patch.state === "closed" ? "close" : "reopen";
    if (patch.assignee !== undefined) {
      fields.assignee_ids =
        patch.assignee === null ? "0" : String(await userId(host, patch.assignee, settings));
    }
    if (patch.milestone !== undefined) {
      fields.milestone_id =
        patch.milestone === null
          ? "0"
          : String(await milestoneId(host, projectPath, patch.milestone, settings));
    }
    if (!Object.keys(fields).length) {
      return { status: "error", message: "Nothing to change." };
    }
    const raw = await glabApi<GitLabIssue>(host, `${projectPath}/issues/${iid}`, settings.glabPath, {
      method: "PUT",
      fields,
    });
    return { status: "ok", issue: toIssue(host, raw) };
  } catch (error) {
    return writeFailure(error, host);
  }
}

async function userId(host: string, username: string, settings: ResolvedSettings): Promise<number> {
  const users = await glabApi<{ id: number; username: string }[]>(
    host,
    `users?${query({ username })}`,
    settings.glabPath,
  );
  const user = users.find((entry) => entry.username.toLowerCase() === username.toLowerCase());
  if (!user) throw new GlabError("other", `There is no user @${username} on ${host}.`, host);
  return user.id;
}

async function milestoneId(
  host: string,
  projectPath: string,
  title: string,
  settings: ResolvedSettings,
): Promise<number> {
  const milestones = await glabApi<{ id: number; title: string }[]>(
    host,
    `${projectPath}/milestones?${query({ title, include_ancestors: "true" })}`,
    settings.glabPath,
  );
  const milestone = milestones.find((entry) => entry.title === title);
  if (!milestone) {
    throw new GlabError("other", `The project has no milestone "${title}".`, host);
  }
  return milestone.id;
}

export async function listIssues(
  input: RpcInput<typeof listIssuesRpc>,
  settings: ResolvedSettings,
): Promise<RpcOutput<typeof listIssuesRpc>> {
  try {
    return await fetchIssues(input, settings);
  } catch (error) {
    return failure(error, settings.host);
  }
}

async function fetchIssues(
  input: RpcInput<typeof listIssuesRpc>,
  settings: ResolvedSettings,
): Promise<RpcOutput<typeof listIssuesRpc>> {
  const common = {
    state: input.state === "all" ? undefined : input.state,
    search: input.search.trim(),
    order_by: "updated_at",
    sort: "desc",
    per_page: input.perPage ?? PAGE_SIZE,
    with_labels_details: "true",
    labels: input.labels?.length ? input.labels.join(",") : undefined,
  };

  if (input.directory) {
    const remote = await readRemote(input.directory);
    const project = `projects/${encodeProject(remote.path)}`;
    const endpoint = `${project}/issues?${query({ ...common, scope: input.scope })}`;
    const [raw, labels] = await Promise.all([
      glabApi<GitLabIssue[]>(remote.host, endpoint, settings.glabPath),
      // The filter still works from the issues' own labels when this fails.
      glabApi<GitLabLabel[]>(
        remote.host,
        `${project}/labels?${query({ per_page: 100, include_ancestor_groups: "true" })}`,
        settings.glabPath,
      ).catch(() => []),
    ]);
    return {
      status: "ok",
      host: remote.host,
      project: remote.path,
      issues: raw.map((issue) => toIssue(remote.host, issue)),
      labels: labels.map((label) => ({
        name: label.name,
        color: label.color ?? null,
        priority: label.priority ?? null,
      })),
    };
  }

  // Instance-wide "all" would list every visible issue on the instance; keep it to the user's issues.
  const scope = input.scope === "all" ? "assigned_to_me" : input.scope;
  const endpoint = `issues?${query({ ...common, scope })}`;
  const raw = await glabApi<GitLabIssue[]>(settings.host, endpoint, settings.glabPath);
  return {
    status: "ok",
    host: settings.host,
    project: null,
    issues: raw.map((issue) => toIssue(settings.host, issue)),
    labels: [],
  };
}

export async function searchAttachments(
  { query: text }: RpcInput<typeof searchAttachmentsRpc>,
  settings: ResolvedSettings,
): Promise<PluginAttachmentSearchPayload> {
  const byUrl = parseIssueUrl(text);
  const byReference = byUrl ? null : parseIssueReference(text);
  const direct = byUrl ?? (byReference ? { ...byReference, host: settings.host } : null);
  if (direct) {
    const endpoint = `projects/${encodeProject(direct.path)}/issues/${direct.iid}`;
    const raw = await glabApi<GitLabIssue>(direct.host, endpoint, settings.glabPath);
    return { items: [toIssue(direct.host, raw).attachment] };
  }

  const endpoint = `issues?${query({
    scope: "assigned_to_me",
    state: "opened",
    search: text.trim(),
    order_by: "updated_at",
    per_page: 20,
    with_labels_details: "true",
  })}`;
  const raw = await glabApi<GitLabIssue[]>(settings.host, endpoint, settings.glabPath);
  return { items: raw.map((issue) => toIssue(settings.host, issue).attachment) };
}

const REMOTE_CACHE_MS = 60_000;
const MATCH_CONCURRENCY = 8;
const remoteCache = new Map<string, { at: number; remotes: Promise<string[]> }>();

/** "host/path" of every remote of the repository rooted exactly at `path`; empty for anything else. */
function remotesOf(path: string): Promise<string[]> {
  const cached = remoteCache.get(path);
  if (cached && Date.now() - cached.at < REMOTE_CACHE_MS) return cached.remotes;
  const remotes = (async () => {
    // `git -C` walks up to a parent repository; only a project that is itself a checkout counts.
    const top = await gitOutput(path, ["rev-parse", "--show-toplevel"]).catch(() => "");
    if (!top || (await realpath(top).catch(() => top)) !== (await realpath(path).catch(() => path))) {
      return [];
    }
    const output = await gitOutput(path, ["remote", "-v"]).catch(() => "");
    return output
      .split("\n")
      .map((line) => parseRemoteUrl(line.split(/\s+/)[1] ?? ""))
      .filter((remote): remote is GitLabRemote => remote !== null)
      .map((remote) => `${remote.host}/${remote.path}`.toLowerCase());
  })();
  remoteCache.set(path, { at: Date.now(), remotes });
  return remotes;
}

/** Checkouts among `paths` with a remote pointing at `host`/`project`. Unreadable paths are skipped. */
export async function matchProjects({
  host,
  project,
  paths,
}: RpcInput<typeof matchProjectsRpc>): Promise<RpcOutput<typeof matchProjectsRpc>> {
  const wanted = `${host}/${project}`.toLowerCase();
  const matched: string[] = [];
  const queue = [...new Set(paths)];
  async function worker() {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      if ((await remotesOf(path)).includes(wanted)) matched.push(path);
    }
  }
  await Promise.all(Array.from({ length: MATCH_CONCURRENCY }, worker));
  return { paths: paths.filter((path) => matched.includes(path)) };
}
