/// <reference types="node" />
import type { PluginAttachmentSearchPayload, RpcInput, RpcOutput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import { URLSearchParams } from "node:url";
import type { listIssuesRpc, searchAttachmentsRpc } from "../shared/gitlab";
import { encodeProject, GlabError, glabApi, toIssue, type GitLabIssue } from "./glab";
import { parseIssueReference, parseIssueUrl, parseRemoteUrl, type GitLabRemote } from "./remote";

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

export async function listIssues(
  input: RpcInput<typeof listIssuesRpc>,
  settings: ResolvedSettings,
): Promise<RpcOutput<typeof listIssuesRpc>> {
  try {
    return await fetchIssues(input, settings);
  } catch (error) {
    if (error instanceof GlabError && error.kind === "auth") {
      return { status: "needs_login", host: error.host ?? settings.host, message: error.message };
    }
    if (error instanceof GlabError && error.kind === "missing") {
      return { status: "glab_missing", message: error.message };
    }
    return { status: "error", message: error instanceof Error ? error.message : String(error) };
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
    per_page: PAGE_SIZE,
  };

  if (input.directory) {
    const remote = await readRemote(input.directory);
    const endpoint = `projects/${encodeProject(remote.path)}/issues?${query({ ...common, scope: input.scope })}`;
    const raw = await glabApi<GitLabIssue[]>(remote.host, endpoint, settings.glabPath);
    return {
      status: "ok",
      host: remote.host,
      project: remote.path,
      issues: raw.map((issue) => toIssue(remote.host, issue)),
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
  })}`;
  const raw = await glabApi<GitLabIssue[]>(settings.host, endpoint, settings.glabPath);
  return { items: raw.map((issue) => toIssue(settings.host, issue).attachment) };
}
