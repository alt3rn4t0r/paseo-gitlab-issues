/// <reference types="node" />
/** Pure parsing helpers. Only Node built-ins, so tests can load this file directly. */
import { URL } from "node:url";

/** `https://GitLab.example.com/` -> `gitlab.example.com`. Keeps a port. */
export function normalizeHost(value: string): string {
  return value
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase();
}

export interface GitLabRemote {
  /** Host passed to `glab api --hostname`. */
  host: string;
  /** Project path with namespace, e.g. `group/subgroup/project`. */
  path: string;
}

/**
 * Parses a Git remote URL into the GitLab host and project path.
 * Supports `git@host:path.git`, `ssh://git@host:port/path.git` and `https://host/path.git`.
 * SSH ports are dropped because the API is served over HTTPS; HTTPS ports are kept.
 */
export function parseRemoteUrl(remote: string): GitLabRemote | null {
  const value = remote.trim();
  if (!value) return null;

  const scp = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/\/)(.+)$/.exec(value);
  if (scp && !value.includes("://")) {
    return toRemote(scp[1], scp[2]);
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!["ssh:", "git+ssh:", "https:", "http:"].includes(url.protocol)) return null;
  const keepPort = url.protocol === "https:" || url.protocol === "http:";
  const host = keepPort && url.port ? `${url.hostname}:${url.port}` : url.hostname;
  return toRemote(host, url.pathname);
}

function toRemote(host: string, rawPath: string): GitLabRemote | null {
  const path = rawPath
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
  if (!host || !path.includes("/")) return null;
  return { host: host.toLowerCase(), path };
}

export interface IssueUrl {
  host: string;
  path: string;
  iid: number;
}

/** Parses `https://host/group/project/-/issues/12` (also `/-/work_items/12`). */
export function parseIssueUrl(value: string): IssueUrl | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const match = /^\/(.+?)\/-\/(?:issues|work_items)\/(\d+)\/?$/.exec(url.pathname);
  if (!match) return null;
  return { host: url.host.toLowerCase(), path: match[1], iid: Number(match[2]) };
}

/** Parses `group/project#12`. */
export function parseIssueReference(value: string): { path: string; iid: number } | null {
  const match = /^([\w.-]+(?:\/[\w.-]+)+)#(\d+)$/.exec(value.trim());
  if (!match) return null;
  return { path: match[1], iid: Number(match[2]) };
}
