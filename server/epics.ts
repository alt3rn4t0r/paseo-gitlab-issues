import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type {
  getEpicRpc,
  listEpicsRpc,
  searchEpicAttachmentsRpc,
  EpicSummary,
} from "../shared/gitlab";
import {
  glabApi,
  GlabError,
  toIssue,
  type GitLabIssue,
  type GitLabNote,
} from "./glab.ts";
import { readRemote, failure, type ResolvedSettings } from "./issues.ts";
import {
  epicSummary,
  parseEpicReference,
  toEpic,
  withEpicRelations,
  type GitLabEpic,
} from "./epic-model.ts";

import {
  accessibleEpicGroups,
  EpicSearchUnavailable,
  mergeEpics,
  invalidateEpicMetadata,
  searchEpics,
} from "./epic-search.ts";

import { probeEpicCapability } from "./epic-capability.ts";

import { createRequestPool } from "./request-pool.ts";

const EPICS_UNAVAILABLE =
  "This GitLab instance or group doesn't have Epics (requires Premium/Ultimate). Check your group access as well.";

type Api = typeof glabApi;
interface Group {
  id: number;
  full_path: string;
  parent_id: number | null;
}
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/** Use only the API path: GitLab can advertise a different hostname or port. */
function parentTarget(link: string | null | undefined) {
  if (!link) return null;
  try {
    const path = new URL(link, "https://gitlab.example.com").pathname;
    const match = /\/api\/v4\/groups\/([1-9]\d*)\/epics\/([1-9]\d*)\/?$/.exec(
      path,
    );
    return match
      ? { group: match[1], endpoint: `groups/${match[1]}/epics/${match[2]}` }
      : null;
  } catch {
    return null;
  }
}

export function epicUnavailable(error: unknown): boolean {
  return (
    error instanceof GlabError &&
    (error.kind === "forbidden" || error.kind === "not_found")
  );
}
function epicFailure(error: unknown, host: string) {
  return epicUnavailable(error)
    ? {
        status: "unavailable" as const,
        message: EPICS_UNAVAILABLE,
      }
    : failure(error, host);
}

/** Bound large responses, but never silently present a partial hierarchy as complete. */
async function pages<T>(
  api: Api,
  host: string,
  endpoint: string,
  glabPath: string,
  warnings: string[],
  label: string,
): Promise<T[]> {
  const result: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await api<T[]>(
      host,
      `${endpoint}${endpoint.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`,
      glabPath,
    );
    result.push(...batch);
    if (batch.length < PAGE_SIZE) return result;
  }
  warnings.push(
    `${label}: only the first ${MAX_PAGES * PAGE_SIZE} entries are shown.`,
  );
  return result;
}

async function groups(
  api: Api,
  host: string,
  group: string | number,
  glabPath: string,
  warnings: string[],
): Promise<Group[]> {
  const result: Group[] = [];
  const visited = new Set<number>();
  let next: string | number | null = group;
  while (next !== null) {
    let entry: Group;
    try {
      entry = await api<Group>(
        host,
        `groups/${encodeURIComponent(next)}`,
        glabPath,
      );
    } catch (error) {
      if (!epicUnavailable(error) || !result.length) throw error;
      warnings.push(
        "An ancestor group is inaccessible; only accessible groups are shown.",
      );
      break;
    }
    if (visited.has(entry.id)) break;
    visited.add(entry.id);
    result.push(entry);
    next = entry.parent_id;
  }
  return result;
}

export async function listEpics(
  input: RpcInput<typeof listEpicsRpc>,
  settings: ResolvedSettings,
  api: Api = glabApi,
  remoteOf = readRemote,
): Promise<RpcOutput<typeof listEpicsRpc>> {
  if (input.refresh) {
    invalidateEpicMetadata(settings, api);
  }
  if (input.scope) return listScopedEpics(input, settings, api, remoteOf);
  let host = settings.host;
  try {
    let group: string | number = input.group?.trim() ?? "";
    if (input.directory) {
      const remote = await remoteOf(input.directory);
      host = remote.host;
      const project = await api<{ namespace: { kind: string; id: number } }>(
        host,
        `projects/${encodeURIComponent(remote.path)}`,
        settings.glabPath,
      );
      if (project.namespace.kind !== "group")
        return {
          status: "unavailable",
          message: "This project belongs to a personal namespace, not a group.",
        };
      group = project.namespace.id;
    }
    if (!group)
      return {
        status: "unavailable",
        message:
          "Open a GitLab workspace, or enter a group path to browse epics.",
      };
    const warnings: string[] = [];
    const ancestors = await groups(
      api,
      host,
      group,
      settings.glabPath,
      warnings,
    );
    const epics = new Map<string, ReturnType<typeof toEpic>>();
    let available = false;
    for (const ancestor of ancestors) {
      try {
        const params = new URLSearchParams({
          state: input.state,
          search: input.search.trim(),
          include_descendant_groups: "false",
          include_ancestor_groups: "false",
          order_by: "updated_at",
          sort: "desc",
          with_labels_details: "true",
        });
        const raw = await pages<GitLabEpic>(
          api,
          host,
          `groups/${ancestor.id}/epics?${params}`,
          settings.glabPath,
          warnings,
          ancestor.full_path,
        );
        available = true;
        for (const item of raw) {
          const epic = toEpic(host, item, ancestor.full_path);
          epics.set(epic.id, epic);
        }
      } catch (error) {
        if (!epicUnavailable(error)) throw error;
        warnings.push(`Epics unavailable in ${ancestor.full_path} (403/404).`);
      }
    }
    if (!available)
      return {
        status: "unavailable",
        message:
          "Epics are unavailable in this group and its ancestors (403/404). Issues are still available.",
      };
    return {
      status: "ok",
      host,
      epics: [...epics.values()].sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
      warnings,
    };
  } catch (error) {
    return epicFailure(error, host);
  }
}

/** The explicit scopes are independent of the legacy group-only RPC callers. */
async function listScopedEpics(
  input: RpcInput<typeof listEpicsRpc>,
  settings: ResolvedSettings,
  api: Api,
  remoteOf: typeof readRemote,
): Promise<RpcOutput<typeof listEpicsRpc>> {
  const warnings: string[] = [];
  let current = settings;
  let roots: string[] | undefined;
  let descendantRoots: string[] | undefined;
  async function allRoots() {
    if (roots) return roots;
    if (input.group?.trim()) return (roots = [input.group.trim()]);
    if (input.directory) {
      let remote: Awaited<ReturnType<typeof readRemote>> | null = null;
      try {
        remote = await remoteOf(input.directory);
      } catch (error) {
        if (!(error instanceof GlabError) || error.kind !== "not_gitlab")
          throw error;
      }
      if (remote) {
        current = { ...settings, host: remote.host };
        const project = await api<{
          namespace: { kind: string; full_path: string };
        }>(
          remote.host,
          `projects/${encodeURIComponent(remote.path)}`,
          settings.glabPath,
        );
        if (input.refresh) {
          invalidateEpicMetadata(current, api);
        }
        if (project.namespace.kind === "group") {
          const groupPath = project.namespace.full_path;
          descendantRoots = [groupPath];
          // Namespace paths expose every ancestor even if an intermediate group is unreadable.
          const segments = groupPath.split("/");
          return (roots = segments.map((_, index) =>
            segments.slice(0, segments.length - index).join("/"),
          ));
        }
        warnings.push(
          "This project belongs to a personal namespace; showing your accessible groups.",
        );
      }
    }
    return (roots = await accessibleEpicGroups(current, api, warnings));
  }
  try {
    if (input.scope === "all" && (input.directory || input.group?.trim()))
      await allRoots();
    try {
      const result = await searchEpics(
        {
          scopes: [input.scope!],
          state: input.state,
          search: input.search,
          roots,
          descendantRoots,
        },
        current,
        api,
      );
      return {
        status: "ok",
        host: current.host,
        ...result,
        warnings: [...warnings, ...result.warnings],
        personalFiltersAvailable: true,
      };
    } catch (error) {
      if (!(error instanceof EpicSearchUnavailable) && !epicUnavailable(error))
        throw error;
    }
    warnings.push(
      "Assigned to me and Created by me are unavailable on this GitLab version. Showing All epics using the REST API.",
    );
    const all = await allRoots();
    const epics: ReturnType<typeof toEpic>[] = [];
    let available = all.length === 0;
    for (const root of all) {
      try {
        const params = new URLSearchParams({
          state: input.state,
          search: input.search.trim(),
          include_descendant_groups:
            descendantRoots && !descendantRoots.includes(root)
              ? "false"
              : "true",
          include_ancestor_groups: "false",
          order_by: "updated_at",
          sort: "desc",
          with_labels_details: "true",
        });
        const items = await pages<GitLabEpic>(
          api,
          current.host,
          `groups/${encodeURIComponent(root)}/epics?${params}`,
          current.glabPath,
          warnings,
          root,
        );
        available = true;
        epics.push(...items.map((item) => toEpic(current.host, item, root)));
      } catch (error) {
        if (!epicUnavailable(error)) throw error;
        warnings.push(`Epics unavailable in ${root} (403/404).`);
      }
    }
    if (!available)
      return {
        status: "unavailable",
        personalFiltersAvailable: false,
        message: `${EPICS_UNAVAILABLE} ${warnings.join(" ")}`,
      };
    return {
      status: "ok",
      host: current.host,
      epics: mergeEpics(epics),
      warnings,
      personalFiltersAvailable: false,
    };
  } catch (error) {
    return epicFailure(error, current.host);
  }
}

export async function getEpic(
  input: RpcInput<typeof getEpicRpc>,
  settings: ResolvedSettings,
  api: Api = glabApi,
): Promise<RpcOutput<typeof getEpicRpc>> {
  api = createRequestPool(api, 4).api;
  const { host, group, iid } = input;
  try {
    const base = `groups/${encodeURIComponent(group)}/epics/${iid}`;
    const raw = await api<GitLabEpic>(host, base, settings.glabPath);
    const warnings: string[] = [];
    async function optional<T>(
      suffix: string,
      label: string,
      endpoint = `${base}/${suffix}`,
    ): Promise<T[]> {
      try {
        return await pages<T>(
          api,
          host,
          endpoint,
          settings.glabPath,
          warnings,
          label,
        );
      } catch (error) {
        if (!epicUnavailable(error)) throw error;
        warnings.push(`${label} unavailable (403/404).`);
        return [];
      }
    }
    const epic = toEpic(host, raw, group);
    async function resolveParent() {
      if (raw.parent_id || raw._links?.parent) {
        let parent: EpicSummary | null = null;
        const target = parentTarget(raw._links?.parent);
        if (target) {
          try {
            const [found, parentGroup] = await Promise.all([
              api<GitLabEpic>(host, target.endpoint, settings.glabPath),
              api<Group>(host, `groups/${target.group}`, settings.glabPath),
            ]);
            parent = {
              ...epicSummary(host, found, parentGroup.full_path),
              groupPath: parentGroup.full_path,
            };
          } catch (error) {
            if (!epicUnavailable(error)) throw error;
          }
        }
        // Older GitLab versions can omit the link; inaccessible links also use this fallback.
        if (!parent && raw.parent_id) {
          let ancestors: Group[] = [];
          try {
            ancestors = await groups(
              api,
              host,
              group,
              settings.glabPath,
              warnings,
            );
          } catch (error) {
            if (!epicUnavailable(error)) throw error;
          }
          const parents = await Promise.all(
            ancestors.map(async (ancestor) => {
              try {
                const candidates = await pages<GitLabEpic>(
                  api,
                  host,
                  `groups/${ancestor.id}/epics?state=all&include_descendant_groups=false`,
                  settings.glabPath,
                  warnings,
                  "Parent lookup",
                );
                const found = candidates.find(
                  (item) => item.id === raw.parent_id,
                );
                if (found) {
                  return epicSummary(host, found, ancestor.full_path);
                }
              } catch (error) {
                if (!epicUnavailable(error)) throw error;
              }
              return null;
            }),
          );
          parent = parents.find((candidate) => candidate !== null) ?? null;
        }
        epic.parent = parent;
        if (!parent)
          warnings.push(
            "Parent epic is inaccessible or outside the fetched pages.",
          );
      }
    }
    const [childRaw, issueRaw, notes] = await Promise.all([
      optional<GitLabEpic>("epics", "Child epics"),
      optional<GitLabIssue>("issues", "Linked issues"),
      optional<GitLabNote>(
        "notes",
        "Discussion",
        `groups/${encodeURIComponent(group)}/epics/${raw.id}/notes?sort=asc&order_by=created_at`,
      ),
      resolveParent(),
    ]);
    const children = childRaw.flatMap((item) => {
      try {
        return [epicSummary(host, item, "")];
      } catch {
        warnings.push(
          `Source group unavailable for child epic ${item.iid}; open it in GitLab.`,
        );
        return [];
      }
    });
    const issues = issueRaw.map((item) => toIssue(host, item));
    return {
      status: "ok",
      epic: withEpicRelations(epic, children, issues, warnings),
      children,
      issues,
      comments: notes
        .filter((note) => !note.system)
        .map((note) => ({
          id: note.id,
          author: note.author?.username ?? "unknown",
          body: note.body,
          createdAt: note.created_at,
        })),
      warnings,
    };
  } catch (error) {
    return epicFailure(error, host);
  }
}

export async function searchEpicAttachments(
  input: RpcInput<typeof searchEpicAttachmentsRpc>,
  settings: ResolvedSettings,
  api: Api = glabApi,
): Promise<RpcOutput<typeof searchEpicAttachmentsRpc>> {
  const target = parseEpicReference(input.query);
  if (!target) {
    try {
      const result = await searchEpics(
        {
          scopes: input.query.trim()
            ? ["assigned_to_me", "created_by_me"]
            : ["assigned_to_me"],
          state: "opened",
          search: input.query,
          limit: 20,
        },
        settings,
        api,
      );
      return { items: result.epics.map((epic) => epic.attachment) };
    } catch (error) {
      if (epicUnavailable(error))
        throw new Error(
          "Personal Epic search is unavailable. Use the All view or paste an exact Epic URL or reference.",
        );
      throw error;
    }
  }
  const detail = await getEpic(
    {
      kind: "epic",
      host: target.host ?? settings.host,
      group: target.group,
      iid: target.iid,
    },
    settings,
    api,
  );
  if (detail.status !== "ok") throw new Error(detail.message);
  return { items: [detail.epic.attachment] };
}

/** Attachment registration stays static, but unsupported hosts are silent. */
export async function searchAvailableEpicAttachments(
  input: RpcInput<typeof searchEpicAttachmentsRpc>,
  settings: ResolvedSettings,
  api: Api = glabApi,
) {
  const direct = parseEpicReference(input.query);
  const current = direct?.host ? { ...settings, host: direct.host } : settings;
  if ((await probeEpicCapability(current, api)) === "unsupported")
    return { items: [] };
  try {
    return await searchEpicAttachments(input, settings, api);
  } catch (error) {
    if (error instanceof EpicSearchUnavailable || epicUnavailable(error))
      return { items: [] };
    throw error;
  }
}
