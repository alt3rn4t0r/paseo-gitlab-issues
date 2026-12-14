import type { Epic, IssueState, Scope } from "../shared/gitlab";
import { glabApi, GlabError } from "./glab.ts";
import { toEpic } from "./epic-model.ts";
import type { ResolvedSettings } from "./issues.ts";

export class EpicSearchUnavailable extends Error {}
type Api = typeof glabApi;

interface Connection<T> {
  nodes: T[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}
export interface EpicWorkItem {
  iid: string;
  title: string;
  state: string;
  description: string | null;
  webUrl: string;
  updatedAt: string;
  namespace: { fullPath: string };
  author: { username: string } | null;
  widgets: {
    labels?: { nodes: { title: string; color: string }[] };
    assignees?: { nodes: { username: string }[] };
  }[];
}

/** Values are GraphQL string literals, passed as one exec argument, never through a shell. */
export function epicWorkItemsQuery(
  group: string,
  username: string,
  scope: Scope,
  state: IssueState,
  search: string,
  first: number,
  after: string | null,
) {
  const args = [
    "types:[EPIC]",
    "includeDescendants:true",
    "sort:UPDATED_DESC",
    `first:${first}`,
  ];
  if (scope === "assigned_to_me")
    args.push(`assigneeUsernames:[${JSON.stringify(username)}]`);
  if (scope === "created_by_me")
    args.push(`authorUsername:${JSON.stringify(username)}`);
  if (state !== "all") args.push(`state:${state}`);
  if (search.trim()) args.push(`search:${JSON.stringify(search.trim())}`);
  if (after) args.push(`after:${JSON.stringify(after)}`);
  return `query { group(fullPath:${JSON.stringify(group)}) { workItems(${args.join(",")}) {
    nodes { iid title state description webUrl updatedAt namespace { fullPath } author { username }
      widgets { ... on WorkItemWidgetLabels { labels(first:100) { nodes { title color } } }
        ... on WorkItemWidgetAssignees { assignees(first:100) { nodes { username } } } } }
    pageInfo { hasNextPage endCursor }
  } } }`;
}

async function graphql<T>(
  api: Api,
  settings: ResolvedSettings,
  query: string,
): Promise<T> {
  const result = await api<{
    data?: T;
    errors?: { message: string; extensions?: { code?: string } }[];
  }>(settings.host, "graphql", settings.glabPath, { query });
  if (result.errors?.length) {
    if (
      result.errors.some(
        (error) =>
          /UNAUTHENTICATED|INVALID_TOKEN/.test(error.extensions?.code ?? "") ||
          /not authenticated|not logged in/i.test(error.message),
      )
    ) {
      throw new GlabError(
        "auth",
        `You are not logged in to ${settings.host}.`,
        settings.host,
      );
    }
    throw new EpicSearchUnavailable(
      "Personal Epic search is unavailable on this GitLab instance. Assigned to me and Created by me filters are unavailable; use Everyone instead.",
    );
  }
  if (!result.data)
    throw new EpicSearchUnavailable(
      "Personal Epic search is unavailable on this GitLab instance. Assigned to me and Created by me filters are unavailable; use Everyone instead.",
    );
  return result.data;
}

export function toWorkItemEpic(host: string, item: EpicWorkItem): Epic {
  const group = item.namespace.fullPath;
  const epic = toEpic(
    host,
    {
      id: 0,
      iid: Number(item.iid),
      title: item.title,
      state: item.state.toLowerCase() === "closed" ? "closed" : "opened",
      description: item.description,
      web_url: item.webUrl,
      updated_at: item.updatedAt,
      author: item.author,
      labels: item.widgets
        .flatMap((widget) => widget.labels?.nodes ?? [])
        .map((label) => ({ name: label.title, color: label.color })),
    },
    group,
  );
  // Work-item IDs and legacy Epic IDs are different; namespace/iid is the shared identity.
  const id = `${host}/epic/${group}&${item.iid}`;
  return {
    ...epic,
    id,
    groupPath: group,
    reference: `${group}&${item.iid}`,
    assignees: item.widgets
      .flatMap((widget) => widget.assignees?.nodes ?? [])
      .map((user) => user.username),
    attachment: { ...epic.attachment, id },
  };
}

export function mergeEpics(epics: Epic[], limit?: number): Epic[] {
  const unique = new Map<string, Epic>();
  for (const epic of epics) {
    const key = `${epic.host}/${epic.groupPath}&${epic.iid}`;
    const previous = unique.get(key);
    if (!previous || previous.updatedAt < epic.updatedAt) unique.set(key, epic);
  }
  const sorted = [...unique.values()].sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.reference.localeCompare(b.reference),
  );
  return limit === undefined ? sorted : sorted.slice(0, limit);
}

/** Group enumeration is bounded and includes accessible top-level groups only. */
export async function accessibleEpicGroups(
  settings: ResolvedSettings,
  api: Api,
  warnings: string[],
) {
  const roots = new Set<string>();
  for (let page = 1; page <= 10; page++) {
    const groups = await api<{ full_path: string }[]>(
      settings.host,
      `groups?top_level_only=true&min_access_level=10&per_page=100&page=${page}`,
      settings.glabPath,
    );
    for (const group of groups) roots.add(group.full_path);
    if (groups.length < 100) break;
    if (page === 10)
      warnings.push("Only the first 1,000 top-level groups were searched.");
  }
  return [...roots];
}

/** Personal queries use the configured GitLab host, independent of workspace remotes. */
export async function searchEpics(
  input: {
    scopes: Scope[];
    state: IssueState;
    search: string;
    limit?: number;
    roots?: string[];
  },
  settings: ResolvedSettings,
  api: Api = glabApi,
) {
  const identity = await graphql<{ currentUser: { username: string } | null }>(
    api,
    settings,
    "query { currentUser { username } }",
  );
  if (!identity.currentUser)
    throw new GlabError(
      "auth",
      `You are not logged in to ${settings.host}.`,
      settings.host,
    );
  const warnings: string[] = [];
  const roots =
    input.roots ?? (await accessibleEpicGroups(settings, api, warnings));
  const epics: Epic[] = [];
  let available = roots.length === 0;
  for (const group of roots) {
    for (const scope of input.scopes) {
      let after: string | null = null;
      const seen = new Set<string>();
      for (let page = 1; page <= 10; page++) {
        let result: {
          group: { workItems: Connection<EpicWorkItem> | null } | null;
        };
        try {
          result = await graphql(
            api,
            settings,
            epicWorkItemsQuery(
              group,
              identity.currentUser.username,
              scope,
              input.state,
              input.search,
              input.limit ?? 100,
              after,
            ),
          );
        } catch (error) {
          if (
            error instanceof GlabError &&
            (error.kind === "forbidden" || error.kind === "not_found")
          ) {
            warnings.push(
              `Personal Epic search unavailable in ${group} (403/404).`,
            );
            break;
          }
          throw error;
        }
        const connection = result.group?.workItems;
        if (!connection) {
          warnings.push(`Personal Epic search unavailable in ${group}.`);
          break;
        }
        available = true;
        epics.push(
          ...connection.nodes.map((node) =>
            toWorkItemEpic(settings.host, node),
          ),
        );
        if (!connection.pageInfo.hasNextPage || input.limit !== undefined)
          break;
        const next = connection.pageInfo.endCursor;
        if (!next || seen.has(next) || page === 10) {
          warnings.push(
            `${group}: personal Epic results are incomplete (pagination limit).`,
          );
          break;
        }
        seen.add(next);
        after = next;
      }
    }
  }
  if (!available)
    throw new EpicSearchUnavailable(
      "Personal Epic search is unavailable in your groups. Assigned to me and Created by me filters are unavailable; use Everyone instead.",
    );
  return { epics: mergeEpics(epics, input.limit), warnings };
}
