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

export type GlabErrorKind = "auth" | "forbidden" | "missing" | "not_found" | "other";

export class GlabError extends Error {
  readonly kind: GlabErrorKind;
  readonly host?: string;

  constructor(kind: GlabErrorKind, message: string, host?: string) {
    super(message);
    this.kind = kind;
    this.host = host;
  }
}

const resolved = new Map<string, string>();

function isMissingBinary(error: unknown): boolean {
  return (error as { code?: unknown } | undefined)?.code === "ENOENT";
}

/** Finds a working glab binary: the configured path, else PATH and common install locations. */
export async function findGlab(glabPath: string): Promise<string> {
  const cached = resolved.get(glabPath);
  if (cached) return cached;
  const candidates = glabPath ? [glabPath] : FALLBACK_PATHS;
  for (const candidate of candidates) {
    try {
      await execCommand(candidate, ["--version"], { timeout: 10_000 });
      resolved.set(glabPath, candidate);
      return candidate;
    } catch (error) {
      if (isMissingBinary(error)) continue;
      throw new GlabError("other", `glab at ${candidate} failed to start: ${String(error)}`);
    }
  }
  throw new GlabError(
    "missing",
    glabPath
      ? `glab was not found at ${glabPath}. Fix the path in the plugin settings.`
      : "The GitLab CLI (glab) is not installed on the daemon machine, or the daemon cannot find it.",
  );
}

export interface GlabWrite {
  method: "PUT" | "POST";
  /** Sent as string fields (`--raw-field`). */
  fields: Record<string, string>;
}

/** The `glab api` arguments; a write adds the method and one `--raw-field` per field. */
export function glabApiArgs(host: string, endpoint: string, write?: GlabWrite): string[] {
  const args = ["api", "--hostname", host];
  if (write) {
    args.push("--method", write.method);
    for (const [key, value] of Object.entries(write.fields)) args.push("--raw-field", `${key}=${value}`);
  }
  args.push(endpoint);
  return args;
}

/** Runs `glab api` and parses the JSON response. Pass `write` to change data. */
export async function glabApi<T>(
  host: string,
  endpoint: string,
  glabPath: string,
  write?: GlabWrite,
): Promise<T> {
  const glab = await findGlab(glabPath);
  try {
    const { stdout } = await execCommand(glab, glabApiArgs(host, endpoint, write), {
      timeout: 20_000,
      maxBuffer: 20 * 1024 * 1024,
    });
    return JSON.parse(stdout) as T;
  } catch (error) {
    throw classifyFailure(host, error);
  }
}

export function classifyFailure(host: string, error: unknown): GlabError {
  const stderr = String((error as { stderr?: unknown }).stderr ?? "").trim();
  const firstLine = stderr.split("\n").find((line) => line.trim()) ?? String(error);
  if (
    /401|unauthorized|not authenticated|no token|authentication|has not been authenticated/i.test(
      stderr,
    )
  ) {
    return new GlabError("auth", `You are not logged in to ${host}.`, host);
  }
  if (/insufficient_scope/i.test(stderr)) {
    return new GlabError(
      "forbidden",
      `Your ${host} token can only read. Log in again with a token that has the api scope.`,
      host,
    );
  }
  if (/\b403\b|forbidden/i.test(stderr)) {
    return new GlabError(
      "forbidden",
      `${host} refused the change. Your role in the project may not allow editing issues.`,
      host,
    );
  }
  if (/404/.test(stderr)) {
    return new GlabError(
      "not_found",
      `GitLab on ${host} returned 404. The project may not exist or you may not have access.`,
      host,
    );
  }
  return new GlabError("other", `glab failed for ${host}: ${firstLine}`, host);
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
  /** Names, or objects when requested with `with_labels_details=true`. */
  labels: (string | { name: string; color?: string | null })[];
  milestone?: { title: string } | null;
  author: GitLabUser | null;
  assignees: GitLabUser[] | null;
  updated_at: string;
  created_at?: string;
  user_notes_count?: number;
  web_url: string;
  references?: { full?: string };
}

function projectPathFromUrl(webUrl: string): string {
  const match = /^https?:\/\/[^/]+\/(.+?)\/-\//.exec(webUrl);
  return match?.[1] ?? "";
}

export function toIssue(host: string, raw: GitLabIssue): Issue {
  // Older instances and some work-item URLs have no "/-/"; the full reference still names the project.
  const projectPath =
    projectPathFromUrl(raw.web_url) || (raw.references?.full ?? "").replace(/#\d+$/, "");
  const reference = raw.references?.full ?? `${projectPath}#${raw.iid}`;
  const description = (raw.description ?? "").slice(0, MAX_DESCRIPTION);
  const labels = (raw.labels ?? []).map((label) =>
    typeof label === "string"
      ? { name: label, color: null }
      : { name: label.name, color: label.color ?? null },
  );
  const milestone = raw.milestone?.title ?? null;
  const assignees = (raw.assignees ?? []).map((user) => user.username);
  const author = raw.author?.username ?? null;

  const lines = [
    `GitLab issue ${reference}: ${raw.title}`,
    `URL: ${raw.web_url}`,
    `State: ${raw.state}`,
  ];
  if (labels.length) lines.push(`Labels: ${labels.map((label) => label.name).join(", ")}`);
  if (milestone) lines.push(`Milestone: ${milestone}`);
  if (author) lines.push(`Author: @${author}`);
  if (assignees.length) lines.push(`Assignees: ${assignees.map((name) => `@${name}`).join(", ")}`);
  lines.push("", description || "(no description)");
  if ((raw.description ?? "").length > MAX_DESCRIPTION) lines.push("", "(description truncated)");

  return {
    id: `${host}/${raw.id}`,
    host,
    iid: raw.iid,
    reference,
    projectPath,
    title: raw.title,
    state: raw.state,
    labels,
    milestone,
    author,
    assignees,
    updatedAt: raw.updated_at,
    createdAt: raw.created_at ?? "",
    comments: raw.user_notes_count ?? 0,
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

export interface GitLabNote {
  id: number;
  body: string;
  system: boolean;
  created_at: string;
  author: GitLabUser | null;
}
