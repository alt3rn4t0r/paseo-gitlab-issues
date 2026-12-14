import type { Epic, IssueState, Scope } from "../shared/gitlab";
import { glabApi, GlabError, isQueryComplexityError } from "./glab.ts";
import { toEpic } from "./epic-model.ts";
import { createRequestPool } from "./request-pool.ts";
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

type QueryInput = {
  scopes: Scope[];
  state: IssueState;
  search: string;
  limit?: number;
  roots?: string[];
  descendantRoots?: string[];
};
export interface EpicQueryPage {
  group: string;
  scope: Scope;
  after: string | null;
  includeDescendants?: boolean;
}
interface GraphqlError {
  message: string;
  path?: (string | number)[];
  extensions?: { code?: string };
}
interface Envelope<T> {
  data?: T | null;
  errors?: GraphqlError[];
}
const METADATA_TTL_MS = 10 * 60_000;
// This selection costs about 51 per alias at first:100, plus currentUser.
// Four aliases leave headroom under the usual authenticated GitLab budget of 250/300.
const ALIAS_BATCH_SIZE = 4;
interface Entry<T> {
  expires: number;
  promise: Promise<T>;
}
interface Metadata {
  batchSize?: number;
  identity?: Entry<string>;
  groups?: Entry<{ roots: string[]; warnings: string[] }>;
}
const metadata = new WeakMap<Api, Map<string, Metadata>>();
function cacheFor(settings: ResolvedSettings, api: Api) {
  let hosts = metadata.get(api);
  if (!hosts) {
    hosts = new Map();
    metadata.set(api, hosts);
  }
  const key = `${settings.host.toLowerCase()}\0${settings.glabPath}`;
  let entry = hosts.get(key);
  if (!entry) {
    entry = {};
    hosts.set(key, entry);
  }
  return entry;
}
export function invalidateEpicMetadata(
  settings: ResolvedSettings,
  api: Api = glabApi,
) {
  metadata
    .get(api)
    ?.delete(`${settings.host.toLowerCase()}\0${settings.glabPath}`);
}
function memo<T>(
  entry: Entry<T> | undefined,
  load: () => Promise<T>,
  save: (entry: Entry<T> | undefined) => void,
): Promise<T> {
  if (entry && Date.now() < entry.expires) return entry.promise;
  const next: Entry<T> = {
    expires: Date.now() + METADATA_TTL_MS,
    promise: Promise.resolve().then(load),
  };
  save(next);
  next.promise.catch(() => {
    next.expires = 0;
  });
  return next.promise;
}
function unavailable() {
  return new EpicSearchUnavailable(
    "Personal Epic search is unavailable on this GitLab instance. Assigned to me and Created by me filters are unavailable; use All instead.",
  );
}
function checkAuthentication(
  result: Envelope<unknown>,
  settings: ResolvedSettings,
) {
  if (
    result.errors?.some(
      (error) =>
        /UNAUTHENTICATED|INVALID_TOKEN|UNAUTHORIZED/.test(
          error.extensions?.code ?? "",
        ) ||
        /not authenticated|not logged in|401\s+unauthorized|(?:invalid|expired) (?:personal )?(?:access )?token|authentication (?:is )?required/i.test(
          error.message,
        ),
    )
  ) {
    throw new GlabError(
      "auth",
      `You are not logged in to ${settings.host}.`,
      settings.host,
    );
  }
}
function workItemsField(
  group: string,
  username: string,
  scope: Scope,
  state: IssueState,
  search: string,
  first: number,
  after: string | null,
  includeDescendants = true,
) {
  const args = [
    "types:[EPIC]",
    `includeDescendants:${includeDescendants}`,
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
  return `group(fullPath:${JSON.stringify(group)}) { workItems(${args.join(",")}) {
    nodes { iid title state description webUrl updatedAt namespace { fullPath } author { username }
      widgets { ... on WorkItemWidgetLabels { labels(first:100) { nodes { title color } } }
        ... on WorkItemWidgetAssignees { assignees(first:100) { nodes { username } } } } }
    pageInfo { hasNextPage endCursor }
  } }`;
}
/** Values are string literals passed as one exec argument, never through a shell. */
export function epicWorkItemsQuery(
  group: string,
  username: string,
  scope: Scope,
  state: IssueState,
  search: string,
  first: number,
  after: string | null,
) {
  return `query { ${workItemsField(group, username, scope, state, search, first, after)} }`;
}
export function epicWorkItemsBatchQuery(
  pages: EpicQueryPage[],
  username: string,
  state: IssueState,
  search: string,
  first: number,
) {
  return `query { currentUser { username } ${pages.map((page, index) => `g${index}: ${workItemsField(page.group, username, page.scope, state, search, first, page.after, page.includeDescendants ?? true)}`).join("\n")} }`;
}
async function currentUsername(
  settings: ResolvedSettings,
  api: Api,
  transport: Api = api,
) {
  const cache = cacheFor(settings, api);
  return memo(
    cache.identity,
    async () => {
      const result = await transport<
        Envelope<{ currentUser: { username: string } | null }>
      >(settings.host, "graphql", settings.glabPath, {
        query: "query { currentUser { username } }",
      });
      checkAuthentication(result, settings);
      if (result.errors?.length || !result.data) throw unavailable();
      if (!result.data.currentUser)
        throw new GlabError(
          "auth",
          `You are not logged in to ${settings.host}.`,
          settings.host,
        );
      return result.data.currentUser.username;
    },
    (entry) => {
      cache.identity = entry;
    },
  );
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

/** Keep an accessible subgroup when its parent is not accessible to this user. */
export function minimalGroupCoverage(paths: string[]): string[] {
  const sorted = [...new Set(paths)].sort(
    (a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b),
  );
  const roots: string[] = [];
  for (const path of sorted)
    if (!roots.some((root) => path === root || path.startsWith(root + "/")))
      roots.push(path);
  return roots;
}

/** Cache discovery, never Epic result data. Failed loads expire immediately. */
export async function accessibleEpicGroups(
  settings: ResolvedSettings,
  api: Api,
  warnings: string[],
  transport: Api = api,
) {
  const cache = cacheFor(settings, api);
  const result = await memo(
    cache.groups,
    async () => {
      const roots = new Set<string>();
      const notices: string[] = [];
      let truncated = false;
      // Reserve the bounded discovery budget for memberships before scanning public groups.
      for (const filter of ["min_access_level=10", "all_available=true"]) {
        for (let page = 1; page <= 10; page++) {
          const groups = await transport<{ full_path: string }[]>(
            settings.host,
            `groups?${filter}&per_page=100&page=${page}`,
            settings.glabPath,
          );
          for (const group of groups) {
            if (roots.size >= 1000 && !roots.has(group.full_path)) {
              truncated = true;
              break;
            }
            roots.add(group.full_path);
          }
          if (roots.size >= 1000) {
            truncated = true;
            break;
          }
          if (groups.length < 100) break;
          if (page === 10) truncated = true;
        }
        if (roots.size >= 1000) break;
      }
      if (truncated)
        notices.push(
          "Group discovery was truncated; member groups were prioritized and results may be incomplete.",
        );
      if (!roots.size)
        notices.push(
          "No accessible GitLab groups were found. Check group access or choose a group.",
        );
      return { roots: minimalGroupCoverage([...roots]), warnings: notices };
    },
    (entry) => {
      cache.groups = entry;
    },
  );
  warnings.push(...result.warnings);
  return result.roots;
}
class IdentityChanged extends Error {}
type GroupResult = { workItems: Connection<EpicWorkItem> | null } | null;
interface PageJob extends EpicQueryPage {
  page: number;
  seen: Set<string>;
}

/** Batch independent group/scope pages; cursors remain independent and failures stay local. */
export async function searchEpics(
  input: QueryInput,
  settings: ResolvedSettings,
  api: Api = glabApi,
  retriedIdentity = false,
): Promise<{ epics: Epic[]; warnings: string[] }> {
  const warnings: string[] = [];
  const pool = createRequestPool(api, 4);
  let username: string;
  let roots: string[];
  try {
    [username, roots] = await Promise.all([
      currentUsername(settings, api, pool.api),
      input.roots
        ? Promise.resolve(input.roots)
        : accessibleEpicGroups(settings, api, warnings, pool.api),
    ]);
  } catch (error) {
    if (error instanceof GlabError && error.kind === "auth") {
      pool.cancel(error);
      invalidateEpicMetadata(settings, api);
    }
    throw error;
  }
  const epics: Epic[] = [];
  let available = roots.length === 0;
  let pending: PageJob[] = [...new Set(roots)].flatMap((group) =>
    input.scopes.map((scope) => ({
      group,
      scope,
      after: null,
      includeDescendants: input.descendantRoots
        ? input.descendantRoots.includes(group)
        : true,
      page: 1,
      seen: new Set<string>(),
    })),
  );
  async function batch(jobs: PageJob[]): Promise<
    {
      job: PageJob;
      connection: Connection<EpicWorkItem> | null;
      complexity?: boolean;
    }[]
  > {
    async function splitComplexity() {
      if (jobs.length === 1)
        return [{ job: jobs[0], connection: null, complexity: true }];
      const middle = Math.ceil(jobs.length / 2);
      const cache = cacheFor(settings, api);
      cache.batchSize = Math.min(cache.batchSize ?? ALIAS_BATCH_SIZE, middle);
      return (
        await Promise.all([
          batch(jobs.slice(0, middle)),
          batch(jobs.slice(middle)),
        ])
      ).flat();
    }
    let result: Envelope<{
      currentUser: { username: string } | null;
      [alias: string]: GroupResult | { username: string };
    }>;
    try {
      result = await pool.api(settings.host, "graphql", settings.glabPath, {
        query: epicWorkItemsBatchQuery(
          jobs,
          username,
          input.state,
          input.search,
          input.limit ?? 100,
        ),
      });
    } catch (error) {
      if (
        error instanceof Error &&
        isQueryComplexityError(error.message) &&
        (!(error instanceof GlabError) ||
          error.kind === "complexity" ||
          error.kind === "other")
      ) {
        return splitComplexity();
      }
      if (
        !(error instanceof GlabError) ||
        !["forbidden", "not_found"].includes(error.kind)
      )
        throw error;
      // A transport error has no alias path. Isolate it without discarding other groups.
      if (jobs.length > 1)
        return (await Promise.all(jobs.map((job) => batch([job])))).flat();
      return jobs.map((job) => ({ job, connection: null }));
    }
    try {
      checkAuthentication(result, settings);
    } catch (error) {
      pool.cancel(error);
      throw error;
    }
    if (result.errors?.some((error) => isQueryComplexityError(error.message))) {
      return splitComplexity();
    }
    if (
      !result.data ||
      (!jobs.some((_, index) => Object.hasOwn(result.data!, `g${index}`)) &&
        result.errors?.length)
    ) {
      throw unavailable();
    }
    if (!result.data.currentUser) {
      const error = new GlabError(
        "auth",
        `You are not logged in to ${settings.host}.`,
        settings.host,
      );
      pool.cancel(error);
      throw error;
    }
    if (result.data.currentUser.username !== username) {
      const error = new IdentityChanged();
      pool.cancel(error);
      throw error;
    }
    return jobs.map((job, index) => {
      const alias = `g${index}`;
      const failed = result.errors?.some((error) => error.path?.[0] === alias);
      return {
        job,
        connection: failed
          ? null
          : ((result.data![alias] as GroupResult)?.workItems ?? null),
      };
    });
  }
  try {
    while (pending.length) {
      const chunks: PageJob[][] = [];
      const batchSize = cacheFor(settings, api).batchSize ?? ALIAS_BATCH_SIZE;
      for (let i = 0; i < pending.length; i += batchSize)
        chunks.push(pending.slice(i, i + batchSize));
      const settled = await Promise.allSettled(
        chunks.map((chunk) => batch(chunk)),
      );
      const failed = settled.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      if (failed) throw failed.reason;
      pending = [];
      for (const result of settled) {
        if (result.status !== "fulfilled") continue;
        for (const { job, connection, complexity } of result.value) {
          if (!connection) {
            if (complexity) available = true;
            warnings.push(
              complexity
                ? `Personal Epic search unavailable in ${job.group} (query complexity limit).`
                : `Personal Epic search unavailable in ${job.group}.`,
            );
            continue;
          }
          available = true;
          epics.push(
            ...connection.nodes.map((node) =>
              toWorkItemEpic(settings.host, node),
            ),
          );
          if (!connection.pageInfo.hasNextPage || input.limit !== undefined)
            continue;
          const cursor = connection.pageInfo.endCursor;
          if (!cursor || job.seen.has(cursor) || job.page === 10) {
            warnings.push(
              `${job.group}: personal Epic results are incomplete (pagination limit).`,
            );
            continue;
          }
          job.seen.add(cursor);
          pending.push({ ...job, page: job.page + 1, after: cursor });
        }
      }
    }
  } catch (error) {
    if (error instanceof IdentityChanged && !retriedIdentity) {
      invalidateEpicMetadata(settings, api);
      return searchEpics(input, settings, api, true);
    }
    if (error instanceof GlabError && error.kind === "auth")
      invalidateEpicMetadata(settings, api);
    throw error;
  }
  if (!available)
    throw new EpicSearchUnavailable(
      "Personal Epic search is unavailable in your groups. Assigned to me and Created by me filters are unavailable; use All instead.",
    );
  return { epics: mergeEpics(epics, input.limit), warnings };
}
