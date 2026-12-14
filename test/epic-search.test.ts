import assert from "node:assert/strict";
import { test } from "node:test";
import { EpicSchema, listEpicsRpc } from "../shared/gitlab.ts";
import {
  defaultIssueScope,
  ISSUE_SCOPES,
  ISSUE_STATES,
} from "../client/logic.ts";
import {
  epicWorkItemsQuery,
  epicWorkItemsBatchQuery,
  invalidateEpicMetadata,
  searchEpics,
  toWorkItemEpic,
  mergeEpics,
  type EpicWorkItem,
} from "../server/epic-search.ts";
import { listEpics, searchEpicAttachments } from "../server/epics.ts";
import { GlabError, type glabApi } from "../server/glab.ts";

const host = "gitlab.example.com";
const settings = { host, glabPath: "" };
const item = (overrides: Partial<EpicWorkItem> = {}): EpicWorkItem => ({
  iid: "7",
  title: "Delivery",
  state: "OPEN",
  description: "Plan",
  updatedAt: "2026-12-01T00:00:00Z",
  webUrl: `https://${host}/groups/team/sub/-/work_items/7`,
  namespace: { fullPath: "team/sub" },
  author: { username: "alice" },
  widgets: [
    { labels: { nodes: [{ title: "priority", color: "#ff0000" }] } },
    { assignees: { nodes: [{ username: "alice" }] } },
  ],
  ...overrides,
});
const connection = (nodes: EpicWorkItem[], next: string | null = null) => ({
  data: {
    group: {
      workItems: {
        nodes,
        pageInfo: { hasNextPage: next !== null, endCursor: next },
      },
    },
  },
});
function fake(
  handler: (endpoint: string, fields: Record<string, string>) => unknown,
): typeof glabApi {
  return async <T>(
    _host: string,
    endpoint: string,
    _path: string,
    fields: Record<string, string> = {},
  ): Promise<T> => {
    const aliases = [...(fields.query ?? "").matchAll(/(g\d+): (group\()/g)];
    if (endpoint === "graphql" && aliases.length) {
      const data: Record<string, unknown> = {
        currentUser: { username: "alice" },
      };
      const errors: unknown[] = [];
      for (let index = 0; index < aliases.length; index++) {
        const alias = aliases[index];
        const start = alias.index! + alias[1].length + 2;
        const end =
          index + 1 < aliases.length
            ? aliases[index + 1].index!
            : fields.query.lastIndexOf("}");
        const result = (await handler(endpoint, {
          ...fields,
          query: `query { ${fields.query.slice(start, end).trim()} }`,
        })) as { data?: { group?: unknown }; errors?: unknown[] };
        if (result.data) data[alias[1]] = result.data.group;
        if (result.errors) errors.push(...result.errors);
      }
      return { data, errors } as T;
    }
    return handler(endpoint, fields) as T;
  };
}
function personalApi(handler: (query: string) => unknown): typeof glabApi {
  return fake((endpoint, fields) => {
    if (endpoint.startsWith("groups?"))
      return [{ full_path: "team" }, { full_path: "other" }];
    if (fields.query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    assert.equal(endpoint, "graphql");
    return handler(fields.query);
  });
}

test("Epic and Issue scope labels, states and default scopes are shared", () => {
  assert.deepEqual(
    ISSUE_SCOPES.map((option) => option.label),
    ["Assigned to me", "Created by me", "All"],
  );
  assert.deepEqual(
    ISSUE_STATES.map((option) => option.label),
    ["Open", "Closed", "All"],
  );
  assert.equal(defaultIssueScope(), "assigned_to_me");
  assert.equal(defaultIssueScope("/workspace"), "all");
});

test("GraphQL queries encode values, cursor, state, descendants and each scope correctly", () => {
  const assigned = epicWorkItemsQuery(
    "team/sub",
    'a"b',
    "assigned_to_me",
    "opened",
    'release "one"',
    20,
    "cursor",
  );
  assert.ok(assigned.includes('assigneeUsernames:["a\\"b"]'));
  assert.ok(assigned.includes('search:"release \\"one\\""'));
  assert.ok(assigned.includes("includeDescendants:true"));
  assert.ok(assigned.includes("state:opened"));
  assert.ok(assigned.includes('after:"cursor"'));
  const created = epicWorkItemsQuery(
    "team",
    "alice",
    "created_by_me",
    "closed",
    "",
    100,
    null,
  );
  assert.ok(created.includes('authorUsername:"alice"'));
  assert.ok(created.includes("state:closed"));
  assert.ok(!created.includes("assigneeUsernames:"));
  const all = epicWorkItemsQuery("team", "alice", "all", "all", "", 100, null);
  for (const field of [
    "state:",
    "authorUsername:",
    "assigneeUsernames:",
    "search:",
    "after:",
  ])
    assert.ok(!all.includes(field));
});

test("GraphQL mapping preserves labels, author, assignees and group identity for REST detail targets", () => {
  const epic = toWorkItemEpic(host, item());
  EpicSchema.parse(epic);
  assert.equal(epic.reference, "team/sub&7");
  assert.equal(epic.attachment.identifier, epic.reference);
  assert.equal(epic.groupPath, "team/sub");
  assert.equal(epic.state, "opened");
  assert.equal(epic.author, "alice");
  assert.deepEqual(epic.assignees, ["alice"]);
  assert.deepEqual(epic.labels, [{ name: "priority", color: "#ff0000" }]);
});

test("personal search merges multiple groups, removes duplicates and orders updatedAt descending", async () => {
  const result = await searchEpics(
    { scopes: ["assigned_to_me"], state: "opened", search: "" },
    settings,
    personalApi((query) =>
      query.includes('fullPath:"team"')
        ? connection([
            item(),
            item({ iid: "8", updatedAt: "2026-12-02T00:00:00Z" }),
          ])
        : connection([
            item(),
            item({
              iid: "9",
              namespace: { fullPath: "other" },
              updatedAt: "2026-12-03T00:00:00Z",
            }),
          ]),
    ),
  );
  assert.deepEqual(
    result.epics.map((epic) => epic.reference),
    ["other&9", "team/sub&8", "team/sub&7"],
  );
  assert.deepEqual(result.warnings, []);
  assert.equal(mergeEpics([result.epics[0], result.epics[0]], 1).length, 1);
});

test("cursor pagination completes group results without assuming a single page", async () => {
  let calls = 0;
  const result = await searchEpics(
    { scopes: ["created_by_me"], state: "all", search: "", roots: ["team"] },
    settings,
    personalApi((query) => {
      calls++;
      return query.includes('after:"next"')
        ? connection([item({ iid: "8" })])
        : connection([item()], "next");
    }),
  );
  assert.equal(calls, 2);
  assert.equal(result.epics.length, 2);
});

test("All in a GitLab workspace includes its namespace and ancestor groups", async () => {
  const calls: string[] = [];
  const api = fake((endpoint, fields) => {
    calls.push(endpoint);
    if (endpoint === "projects/team%2Fsub%2Fproject")
      return { namespace: { kind: "group", full_path: "team/sub" } };
    if (fields.query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    if (endpoint === "groups/team%2Fsub")
      return { id: 10, full_path: "team/sub", parent_id: 1 };
    if (endpoint === "groups/1")
      return { id: 1, full_path: "team", parent_id: null };
    if (fields.query.includes('fullPath:"team/sub"'))
      assert.ok(fields.query.includes("includeDescendants:true"));
    else {
      assert.ok(fields.query.includes('fullPath:"team"'));
      assert.ok(fields.query.includes("includeDescendants:false"));
    }
    assert.ok(!fields.query.includes("assigneeUsernames:"));
    return connection([item()]);
  });
  const result = await listEpics(
    { scope: "all", directory: "/workspace", state: "all", search: "" },
    settings,
    api,
    async () => ({ host, path: "team/sub/project" }),
  );
  listEpicsRpc.output.parse(result);
  assert.equal(result.status, "ok");
  assert.ok(!calls.some((endpoint) => endpoint.startsWith("groups?")));
});

test("personal scopes do not depend on the workspace remote", async () => {
  const result = await listEpics(
    {
      scope: "assigned_to_me",
      directory: "/non-gitlab",
      state: "opened",
      search: "",
    },
    settings,
    personalApi(() => connection([item()])),
    async () => {
      assert.fail("Personal search must not inspect the workspace");
    },
  );
  assert.equal(result.status, "ok");
});

test("All outside a GitLab workspace automatically merges accessible top-level groups", async () => {
  const result = await listEpics(
    {
      scope: "all",
      directory: "/non-gitlab",
      state: "closed",
      search: "delivery",
    },
    settings,
    personalApi((query) => {
      assert.ok(query.includes("state:closed"));
      assert.ok(query.includes('search:"delivery"'));
      return connection([item()]);
    }),
    async () => {
      throw new GlabError("not_gitlab", "Not GitLab");
    },
  );
  assert.equal(result.status, "ok");
  if (result.status === "ok") assert.equal(result.epics.length, 1);
});

test("unsupported GraphQL and HTTP 403/404 explicitly fall back to REST All with state and search", async () => {
  for (const mode of ["schema", "forbidden", "not_found"] as const) {
    const api = fake((endpoint, fields) => {
      if (endpoint === "graphql") {
        if (mode === "schema")
          return { errors: [{ message: "Field workItems does not exist" }] };
        throw new GlabError(mode, "Unsupported");
      }
      if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
      assert.ok(endpoint.startsWith("groups/team/epics?"));
      assert.ok(endpoint.includes("include_descendant_groups=true"));
      assert.ok(endpoint.includes("state=closed"));
      assert.ok(endpoint.includes("search=release"));
      return [
        {
          id: 12,
          iid: 7,
          title: "Release",
          state: "closed",
          web_url: `https://${host}/groups/team/-/epics/7`,
        },
      ];
    });
    const result = await listEpics(
      { scope: "created_by_me", state: "closed", search: "release" },
      settings,
      api,
    );
    listEpicsRpc.output.parse(result);
    assert.equal(result.status, "ok");
    if (result.status !== "ok") continue;
    assert.equal(result.personalFiltersAvailable, false);
    assert.match(
      result.warnings[0],
      /Assigned to me and Created by me are unavailable/,
    );
    assert.equal(result.epics.length, 1);
  }
});

test("CE with unavailable REST epics reports unsupported capabilities instead of empty success", async () => {
  const result = await listEpics(
    { scope: "assigned_to_me", state: "opened", search: "" },
    settings,
    fake((endpoint) => {
      if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
      throw new GlabError("forbidden", "403");
    }),
  );
  assert.equal(result.status, "unavailable");
  if (result.status === "unavailable")
    assert.equal(result.personalFiltersAvailable, false);
});

test("GraphQL authentication errors never fall back to unfiltered epics", async () => {
  for (const response of [
    null,
    {
      errors: [
        {
          message: "not authenticated",
          extensions: { code: "UNAUTHENTICATED" },
        },
      ],
    },
  ]) {
    const result = await listEpics(
      { scope: "assigned_to_me", state: "opened", search: "" },
      settings,
      fake((endpoint) => {
        if (endpoint.startsWith("groups?")) return [];
        assert.equal(endpoint, "graphql");
        if (response) return response;
        throw new GlabError("auth", "401", host);
      }),
    );
    assert.equal(result.status, "needs_login");
  }
});

test("empty personal results are valid and keep capability support enabled", async () => {
  const result = await listEpics(
    { scope: "created_by_me", state: "opened", search: "" },
    settings,
    personalApi(() => connection([])),
  );
  assert.equal(result.status, "ok");
  if (result.status === "ok") {
    assert.deepEqual(result.epics, []);
    assert.equal(result.personalFiltersAvailable, true);
  }
});

test("attachment browsing defaults to assigned epics and keyword search combines both personal scopes, capped at 20", async () => {
  const queries: string[] = [];
  const api = personalApi((query) => {
    queries.push(query);
    return connection(
      Array.from({ length: 20 }, (_, index) =>
        item({
          iid: String(index + 1),
          namespace: {
            fullPath: query.includes('fullPath:"team"') ? "team" : "other",
          },
        }),
      ),
    );
  });
  const empty = await searchEpicAttachments({ query: "" }, settings, api);
  assert.equal(empty.items.length, 20);
  assert.ok(queries.every((query) => query.includes("assigneeUsernames:")));
  queries.length = 0;
  const search = await searchEpicAttachments(
    { query: "release" },
    settings,
    api,
  );
  assert.equal(search.items.length, 20);
  assert.ok(queries.some((query) => query.includes("authorUsername:")));
  assert.ok(queries.some((query) => query.includes("assigneeUsernames:")));
  assert.ok(
    queries.every(
      (query) =>
        query.includes('search:"release"') && query.includes("first:20"),
    ),
  );
});

test("attachment personal search reports unavailable GraphQL rather than silently returning no results", async () => {
  await assert.rejects(
    searchEpicAttachments(
      { query: "" },
      settings,
      fake(() => ({ errors: [{ message: "unsupported" }] })),
    ),
    /unavailable/,
  );
});
