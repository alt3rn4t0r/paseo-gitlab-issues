import assert from "node:assert/strict";
import { test } from "node:test";
import { listEpics } from "../server/epics.ts";
import { searchEpics, minimalGroupCoverage } from "../server/epic-search.ts";
import { GlabError, type glabApi } from "../server/glab.ts";
const settings = { host: "configured.example.com", glabPath: "" };
const item = (group: string, iid = "1") => ({
  iid,
  title: "Plan",
  state: "OPEN",
  description: null,
  updatedAt: "2026-12-01",
  webUrl: `https://${settings.host}/groups/${group}/-/epics/${iid}`,
  namespace: { fullPath: group },
  author: { username: "alice" },
  widgets: [],
});
function apiFor(
  handler: (host: string, endpoint: string, query: string) => unknown,
): typeof glabApi {
  return async <T>(host, endpoint, _path, fields = {}): Promise<T> =>
    handler(host, endpoint, fields.query ?? "") as T;
}
function response(query: string) {
  return {
    data: {
      currentUser: { username: "alice" },
      ...Object.fromEntries(
        [...query.matchAll(/(g\d+): group\(fullPath:("(?:[^"\\]|\\.)*")/g)].map(
          (match) => [
            match[1],
            {
              workItems: {
                nodes: [item(JSON.parse(match[2]))],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          ],
        ),
      ),
    },
  };
}

test("review #2: workspace All includes every ancestor and deduplicates source results", async () => {
  const queries: string[] = [];
  const api = apiFor((host, endpoint, query) => {
    assert.equal(host, "remote.example.com");
    if (endpoint === "projects/team%2Fsub%2Fdeep%2Fproject")
      return { namespace: { kind: "group", full_path: "team/sub/deep" } };
    if (endpoint === "groups/team%2Fsub%2Fdeep")
      return { id: 3, full_path: "team/sub/deep", parent_id: 2 };
    if (endpoint === "groups/2")
      return { id: 2, full_path: "team/sub", parent_id: 1 };
    if (endpoint === "groups/1")
      return { id: 1, full_path: "team", parent_id: null };
    if (query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    queries.push(query);
    return response(query);
  });
  const result = await listEpics(
    { scope: "all", directory: "/project", state: "all", search: "" },
    settings,
    api,
    async () => ({ host: "remote.example.com", path: "team/sub/deep/project" }),
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(
    new Set(result.epics.map((e) => e.groupPath)),
    new Set(["team", "team/sub", "team/sub/deep"]),
  );
  const query = queries.join("\n");
  assert.match(
    query,
    /fullPath:"team\/sub\/deep"\) \{ workItems\([^)]*includeDescendants:true/,
  );
  assert.match(
    query,
    /fullPath:"team"\) \{ workItems\([^)]*includeDescendants:false/,
  );
  assert.match(
    query,
    /fullPath:"team\/sub"\) \{ workItems\([^)]*includeDescendants:false/,
  );
  assert.deepEqual(result.warnings, []);
});

test("review #3: accessible subgroup membership survives without top-level membership", async () => {
  const endpoints: string[] = [];
  const queries: string[] = [];
  const api = apiFor((_host, endpoint, query) => {
    endpoints.push(endpoint);
    if (endpoint.startsWith("groups?"))
      return [
        { full_path: "private/sub" },
        { full_path: "private/sub/deeper" },
        { full_path: "public" },
        { full_path: "public/sub" },
      ];
    if (query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    queries.push(query);
    return response(query);
  });
  const r = await searchEpics(
    { scopes: ["assigned_to_me"], state: "all", search: "" },
    settings,
    api,
  );
  assert.deepEqual(
    new Set(r.epics.map((e) => e.groupPath)),
    new Set(["private/sub", "public"]),
  );
  assert.ok(
    endpoints.some((endpoint) => endpoint.includes("min_access_level=10")),
  );
  assert.ok(
    endpoints.every((endpoint) => !endpoint.includes("top_level_only")),
  );
  assert.ok(queries.join("").includes('fullPath:"private/sub"'));
  assert.deepEqual(
    minimalGroupCoverage(["a/b", "a", "ab/c", "z/private", "z/private/deep"]),
    ["a", "ab/c", "z/private"],
  );
});

test("review #3: no accessible groups produces a visible notice instead of silent empty success", async () => {
  const api = apiFor((_host, endpoint) =>
    endpoint.startsWith("groups?")
      ? []
      : { data: { currentUser: { username: "alice" } } },
  );
  const r = await listEpics(
    { scope: "assigned_to_me", state: "all", search: "" },
    settings,
    api,
  );
  assert.equal(r.status, "ok");
  if (r.status === "ok") {
    assert.deepEqual(r.epics, []);
    assert.match(r.warnings.join(" "), /No accessible GitLab groups/);
  }
});

test("review #5: remote-instance authentication errors never query the configured instance", async () => {
  const hosts: string[] = [];
  const r = await listEpics(
    { scope: "all", directory: "/project", state: "all", search: "" },
    settings,
    apiFor((host) => {
      hosts.push(host);
      throw new GlabError("auth", "Login required", host);
    }),
    async () => ({ host: "remote.example.com", path: "team/project" }),
  );
  assert.equal(r.status, "needs_login");
  if (r.status === "needs_login") assert.equal(r.host, "remote.example.com");
  assert.deepEqual(hosts, ["remote.example.com"]);
});

test("review #5: unknown failures are propagated; only confirmed non-GitLab workspaces use configured groups", async () => {
  let calls = 0;
  const api = apiFor((_host, endpoint, query) => {
    calls++;
    if (endpoint.startsWith("groups?")) return [{ full_path: "team" }];
    if (query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    return response(query);
  });
  const input = {
    scope: "all" as const,
    directory: "/project",
    state: "all" as const,
    search: "",
  };
  const failed = await listEpics(input, settings, api, async () => {
    throw new Error("Git read denied");
  });
  assert.equal(failed.status, "error");
  assert.equal(calls, 0);
  const ok = await listEpics(input, settings, api, async () => {
    throw new GlabError("not_gitlab", "Known GitHub remote");
  });
  assert.equal(ok.status, "ok");
  assert.ok(calls > 0);
});

test("review #2: an unreadable intermediate ancestor does not prevent querying a higher accessible ancestor", async () => {
  const api = apiFor((_host, endpoint, query) => {
    if (endpoint.startsWith("projects/"))
      return { namespace: { kind: "group", full_path: "team/private/deep" } };
    if (query === "query { currentUser { username } }")
      return { data: { currentUser: { username: "alice" } } };
    const result = response(query) as any;
    const match = [
      ...query.matchAll(/(g\d+): group\(fullPath:("(?:[^"\\]|\\.)*")/g),
    ].find((m) => JSON.parse(m[2]) === "team/private");
    if (match) {
      result.data[match[1]] = null;
      result.errors = [{ message: "Forbidden", path: [match[1]] }];
    }
    return result;
  });
  const result = await listEpics(
    { scope: "all", directory: "/project", state: "all", search: "" },
    settings,
    api,
    async () => ({ host: settings.host, path: "team/private/deep/project" }),
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(
    new Set(result.epics.map((e) => e.groupPath)),
    new Set(["team", "team/private/deep"]),
  );
  assert.equal(result.warnings.length, 1);
});
