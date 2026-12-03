import { execCommand } from "@getpaseo/plugin/server";
import type { Issue } from "../shared/gitlab";

const FALLBACK_PATHS = [
  "glab",
  "/opt/homebrew/bin/glab",
  "/usr/local/bin/glab",
  "/home/linuxbrew/.linuxbrew/bin/glab",
  "/usr/bin/glab",
];

const MAX_DESCRIPTION = 20_000;

export class GlabError extends Error {}

let resolvedGlab: string | null = null;

function isMissingBinary(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === "ENOENT";
}

/** Runs `glab api` and parses the JSON response. Tries the configured path, then common locations. */
export async function glabApi<T>(host: string, endpoint: string, glabPath: string): Promise<T> {
  const candidates = glabPath ? [glabPath] : resolvedGlab ? [resolvedGlab] : FALLBACK_PATHS;
  for (const candidate of candidates) {
    try {
      const { stdout } = await execCommand(candidate, ["api", "--hostname", host, endpoint], {
        timeout: 20_000,
        maxBuffer: 20 * 1024 * 1024,
      });
      if (!glabPath) resolvedGlab = candidate;
      return JSON.parse(stdout) as T;
    } catch (error) {
      if (isMissingBinary(error)) continue;
      throw new GlabError(describeFailure(host, error));
    }
  }
  throw new GlabError(
    glabPath
      ? `glab was not found at ${glabPath}. Fix the path in the plugin settings.`
      : "glab is not installed or not on the daemon's PATH. Install the GitLab CLI, or set its path in the plugin settings.",
  );
}

function describeFailure(host: string, error: unknown): string {
  const stderr = String((error as { stderr?: unknown }).stderr ?? "").trim();
  const firstLine = stderr.split("\n").find((line) => line.trim()) ?? String(error);
  if (/401|unauthorized|not authenticated|no token|authentication/i.test(stderr)) {
    return `glab is not logged in to ${host}. Run "glab auth login --hostname ${host}" on the daemon machine.`;
  }
  if (/404/.test(stderr)) {
    return `GitLab on ${host} returned 404. The project may not exist or you may not have access.`;
  }
  return `glab failed for ${host}: ${firstLine}`;
}

export function encodeProject(path: string): string {
  return encodeURIComponent(path);
}

interface GitLabUser {
  username: string;
}

export interface GitLabIssue {
  id: number;
  iid: number;
  title: string;
  state: string;
  description: string | null;
  labels: string[];
  author: GitLabUser | null;
  assignees: GitLabUser[] | null;
  updated_at: string;
  web_url: string;
  references?: { full?: string };
}

function projectPathFromUrl(webUrl: string): string {
  const match = /^https?:\/\/[^/]+\/(.+?)\/-\//.exec(webUrl);
  return match?.[1] ?? "";
}

export function toIssue(host: string, raw: GitLabIssue): Issue {
  const projectPath = projectPathFromUrl(raw.web_url);
  const reference = raw.references?.full ?? `${projectPath}#${raw.iid}`;
  const description = (raw.description ?? "").slice(0, MAX_DESCRIPTION);
  const labels = raw.labels ?? [];
  const assignees = (raw.assignees ?? []).map((user) => user.username);
  const author = raw.author?.username ?? null;

  const lines = [
    `GitLab issue ${reference}: ${raw.title}`,
    `URL: ${raw.web_url}`,
    `State: ${raw.state}`,
  ];
  if (labels.length) lines.push(`Labels: ${labels.join(", ")}`);
  if (author) lines.push(`Author: @${author}`);
  if (assignees.length) lines.push(`Assignees: ${assignees.map((name) => `@${name}`).join(", ")}`);
  lines.push("", description || "(no description)");
  if ((raw.description ?? "").length > MAX_DESCRIPTION) lines.push("", "(description truncated)");

  return {
    id: `${host}/${raw.id}`,
    iid: raw.iid,
    reference,
    projectPath,
    title: raw.title,
    state: raw.state,
    labels,
    author,
    assignees,
    updatedAt: raw.updated_at,
    webUrl: raw.web_url,
    description,
    attachment: {
      id: `${host}/${raw.id}`,
      identifier: reference,
      title: raw.title,
      subtitle: projectPath || undefined,
      url: raw.web_url,
      text: lines.join("\n"),
      resourceType: "gitlab-issue",
    },
  };
}
