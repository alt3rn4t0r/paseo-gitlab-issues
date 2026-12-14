import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import {
  searchEpics,
  epicWorkItemsBatchQuery,
  invalidateEpicMetadata,
  type EpicWorkItem,
} from "../server/epic-search.ts";
import { createRequestPool } from "../server/request-pool.ts";
import { GlabError, type glabApi } from "../server/glab.ts";
import { listEpics, getEpic } from "../server/epics.ts";

const settings = { host: "gitlab.example.com", glabPath: "" };
const node = (group: string, iid = "1"): EpicWorkItem => ({
  iid,
  title: "Plan",
  description: null,
  state: "OPEN",
  webUrl: `https://${settings.host}/groups/${group}/-/epics/${iid}`,
  updatedAt: "2026-12-01",
  namespace: { fullPath: group },
  author: { username: "alice" },
  widgets: [],
});
const groupResult = (group: string, after: string | null = null) => ({
  workItems: {
    nodes: [node(group, after ? "2" : "1")],
    pageInfo: { hasNextPage: false, endCursor: null },
  },
});
const aliases = (query: string) =>
  [...query.matchAll(/(g\d+): group\(fullPath:("(?:[^"\\]|\\.)*")/g)].map(
    (match) => ({ alias: match[1], group: JSON.parse(match[2]) as string }),
  );
function fixture(
  roots: string[],
  options: {
    batch?: (query: string) => Promise<unknown> | unknown;
    groups?: (call: number) => string[];
    identity?: () => string;
  } = {},
) {
  const counts = { identity: 0, groups: 0, batches: 0, active: 0, max: 0 };
  const api: typeof glabApi = async <T>(
    _host,
    endpoint,
    _path,
    fields = {},
  ): Promise<T> => {
    if (endpoint.startsWith("groups?")) {
      counts.groups++;
      const page = Number(
        new URLSearchParams(endpoint.split("?")[1]).get("page") ?? 1,
      );
      return (options.groups?.(counts.groups) ?? roots)
        .slice((page - 1) * 100, page * 100)
        .map((full_path) => ({ full_path })) as T;
    }
    assert.equal(endpoint, "graphql");
    if (fields.query === "query { currentUser { username } }") {
      counts.identity++;
      return {
        data: { currentUser: { username: options.identity?.() ?? "alice" } },
      } as T;
    }
    counts.batches++;
    counts.active++;
    counts.max = Math.max(counts.max, counts.active);
    try {
      if (options.batch) return (await options.batch(fields.query)) as T;
      return {
        data: {
          currentUser: { username: options.identity?.() ?? "alice" },
          ...Object.fromEntries(
            aliases(fields.query).map(({ alias, group }) => [
              alias,
              groupResult(group),
            ]),
          ),
        },
      } as T;
    } finally {
      counts.active--;
    }
  };
  return { api, counts };
}
const input = {
  scopes: ["assigned_to_me" as const],
  state: "all" as const,
  search: "",
};

test("batch query assigns unique aliases, includes identity, and preserves each scope/cursor", () => {
  const query = epicWorkItemsBatchQuery(
    [
      { group: "a", scope: "assigned_to_me", after: null },
      { group: "b/sub", scope: "created_by_me", after: "next" },
    ],
    "alice",
    "closed",
    "text",
    20,
  );
  assert.ok(query.includes("currentUser { username }"));
  assert.ok(query.includes('g0: group(fullPath:"a")'));
  assert.ok(query.includes('g1: group(fullPath:"b/sub")'));
  assert.ok(query.includes('authorUsername:"alice"'));
  assert.ok(query.includes('assigneeUsernames:["alice"]'));
  assert.ok(query.includes('after:"next"'));
  assert.equal((query.match(/state:closed/g) ?? []).length, 2);
});

test("warm searches use one batch and refresh result data without caching epics", async () => {
  let revision = 0;
  const { api, counts } = fixture(["a", "b"], {
    batch: (query) => ({
      data: {
        currentUser: { username: "alice" },
        ...Object.fromEntries(
          aliases(query).map(({ alias, group }) => [
            alias,
            {
              workItems: {
                nodes: [node(group, String(++revision))],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          ]),
        ),
      },
    }),
  });
  const first = await searchEpics(input, settings, api);
  const second = await searchEpics(input, settings, api);
  assert.equal(counts.identity, 1);
  assert.equal(counts.groups, 1);
  assert.equal(counts.batches, 2);
  assert.notDeepEqual(
    first.epics.map((e) => e.reference),
    second.epics.map((e) => e.reference),
  );
});

test("batches conservatively contain at most four aliases and run with concurrency no greater than four", async () => {
  const roots = Array.from({ length: 125 }, (_, i) => "group" + i);
  const { api, counts } = fixture(roots, {
    batch: async (query) => {
      const pages = aliases(query);
      assert.ok(pages.length <= 4);
      await pause(5);
      return {
        data: {
          currentUser: { username: "alice" },
          ...Object.fromEntries(
            pages.map(({ alias, group }) => [alias, groupResult(group)]),
          ),
        },
      };
    },
  });
  const r = await searchEpics(input, settings, api);
  assert.equal(r.epics.length, 125);
  assert.equal(counts.batches, 32);
  assert.equal(counts.max, 4);
});

test("GraphQL data and alias errors coexist without losing other groups", async () => {
  const { api } = fixture(["good", "denied", "missing"], {
    batch: (query) => ({
      data: {
        currentUser: { username: "alice" },
        g0: groupResult("good"),
        g1: null,
        g2: groupResult("missing"),
      },
      errors: [
        { message: "403 forbidden", path: ["g1", "workItems"] },
        { message: "404 not found", path: ["g2", "workItems"] },
      ],
    }),
  });
  const r = await searchEpics(input, settings, api);
  assert.deepEqual(
    r.epics.map((e) => e.groupPath),
    ["good"],
  );
  assert.equal(r.warnings.length, 2);
});

test("a transport 403 is isolated to its group rather than dropping the entire batch", async () => {
  const { api } = fixture(["good", "denied"], {
    batch: (query) => {
      const pages = aliases(query);
      if (pages.some((page) => page.group === "denied"))
        throw new GlabError("forbidden", "403");
      return {
        data: {
          currentUser: { username: "alice" },
          ...Object.fromEntries(
            pages.map(({ alias, group }) => [alias, groupResult(group)]),
          ),
        },
      };
    },
  });
  const r = await searchEpics(input, settings, api);
  assert.deepEqual(
    r.epics.map((e) => e.groupPath),
    ["good"],
  );
  assert.equal(r.warnings.length, 1);
});

test("pagination batches independent continuation cursors without reloading metadata", async () => {
  const { api, counts } = fixture(["a", "b"], {
    batch: (query) => ({
      data: {
        currentUser: { username: "alice" },
        ...Object.fromEntries(
          aliases(query).map(({ alias, group }) => [
            alias,
            {
              workItems: {
                nodes: [node(group, query.includes("after:") ? "2" : "1")],
                pageInfo: {
                  hasNextPage: !query.includes("after:"),
                  endCursor: "next",
                },
              },
            },
          ]),
        ),
      },
    }),
  });
  const r = await searchEpics(input, settings, api);
  assert.equal(r.epics.length, 4);
  assert.equal(counts.batches, 2);
  assert.equal(counts.identity, 1);
  assert.equal(counts.groups, 1);
});

test("metadata expires after ten minutes and failed loads are not retained", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { api, counts } = fixture(["a"]);
  await searchEpics(input, settings, api);
  t.mock.timers.tick(600001);
  await searchEpics(input, settings, api);
  assert.equal(counts.identity, 2);
  assert.equal(counts.groups, 2);
  invalidateEpicMetadata(settings, api);
  await searchEpics(input, settings, api);
  assert.equal(counts.identity, 3);
});

test("RPC Refresh invalidates username and group membership caches", async () => {
  const { api, counts } = fixture(["a"]);
  const request = {
    scope: "assigned_to_me" as const,
    state: "all" as const,
    search: "",
  };
  await listEpics(request, settings, api);
  await listEpics(request, settings, api);
  assert.equal(counts.identity, 1);
  assert.equal(counts.groups, 1);
  await listEpics({ ...request, refresh: true }, settings, api);
  assert.equal(counts.identity, 2);
  assert.equal(counts.groups, 2);
});

test("metadata is separated by API host and glab path", async () => {
  const { api, counts } = fixture(["a"]);
  await searchEpics(input, settings, api);
  await searchEpics(input, { ...settings, host: "other.example.com" }, api);
  await searchEpics(input, { ...settings, glabPath: "/another/glab" }, api);
  assert.equal(counts.identity, 3);
  assert.equal(counts.groups, 3);
});

test("simultaneous searches share pending metadata loads", async () => {
  const { api, counts } = fixture(["a"]);
  await Promise.all([
    searchEpics(input, settings, api),
    searchEpics(input, settings, api),
  ]);
  assert.equal(counts.identity, 1);
  assert.equal(counts.groups, 1);
  assert.equal(counts.batches, 2);
});

test("authentication failures stop queued requests and signal running requests to abort", async () => {
  let calls = 0;
  let aborted = 0;
  const raw: typeof glabApi = async <T>(
    _host,
    endpoint,
    _path,
    _fields,
    signal,
  ): Promise<T> => {
    calls++;
    if (endpoint === "fail") {
      await pause(1);
      throw new GlabError("auth", "401");
    }
    await new Promise<void>((resolve) => {
      signal?.addEventListener(
        "abort",
        () => {
          aborted++;
          resolve();
        },
        { once: true },
      );
    });
    return [] as T;
  };
  const pool = createRequestPool(raw, 4);
  const requests = Array.from({ length: 10 }, (_, i) =>
    pool.api(settings.host, i === 0 ? "fail" : "ok", ""),
  );
  const results = await Promise.allSettled(requests);
  assert.equal(calls, 4);
  assert.equal(aborted, 3);
  assert.ok(
    results.every(
      (r) => r.status === "rejected" && (r.reason as GlabError).kind === "auth",
    ),
  );
});

test("GraphQL authentication errors cancel queued batches despite partial data", async () => {
  const { api, counts } = fixture(
    Array.from({ length: 120 }, (_, i) => "g" + i),
    {
      batch: async () => {
        await pause(1);
        return {
          data: { currentUser: { username: "alice" }, g0: groupResult("g0") },
          errors: [
            {
              message: "not authenticated",
              extensions: { code: "UNAUTHENTICATED" },
              path: ["g1"],
            },
          ],
        };
      },
    },
  );
  await assert.rejects(
    searchEpics(input, settings, api),
    (e) => (e as GlabError).kind === "auth",
  );
  assert.ok(counts.batches <= 4);
});

test("details request independent relations concurrently within the same limit", async () => {
  let active = 0,
    max = 0;
  const api: typeof glabApi = async <T>(_host, endpoint): Promise<T> => {
    if (endpoint === "groups/team/epics/1")
      return {
        id: 10,
        iid: 1,
        title: "Plan",
        state: "opened",
        web_url: `https://${settings.host}/groups/team/-/epics/1`,
      } as T;
    active++;
    max = Math.max(max, active);
    await pause(5);
    active--;
    return [] as T;
  };
  const r = await getEpic(
    { kind: "epic", host: settings.host, group: "team", iid: 1 },
    settings,
    api,
  );
  assert.equal(r.status, "ok");
  assert.equal(max, 3);
});

test("server complexity limits are learned so subsequent requests avoid oversized retries", async () => {
  const roots = Array.from({ length: 4 }, (_, i) => "root" + i);
  const { api, counts } = fixture(roots, {
    batch: (query) => {
      const pages = aliases(query);
      if (pages.length > 1)
        return {
          errors: [
            {
              message:
                "Query has complexity of 600, which exceeds max complexity of 300",
            },
          ],
        };
      return {
        data: {
          currentUser: { username: "alice" },
          ...Object.fromEntries(
            pages.map(({ alias, group }) => [alias, groupResult(group)]),
          ),
        },
      };
    },
  });
  const a = await searchEpics(input, settings, api);
  const before = counts.batches;
  const b = await searchEpics(input, settings, api);
  assert.equal(a.epics.length, 4);
  assert.deepEqual(a.epics, b.epics);
  assert.equal(before, 7);
  assert.equal(counts.batches - before, 4);
});

test("failed identity discovery is invalidated and a later authenticated request can recover", async () => {
  const base = fixture(["a"]);
  let fail = true;
  const api: typeof glabApi = async <T>(
    host,
    endpoint,
    path,
    fields,
    signal,
  ): Promise<T> => {
    if (
      endpoint === "graphql" &&
      fields?.query === "query { currentUser { username } }" &&
      fail
    ) {
      fail = false;
      throw new GlabError("auth", "401");
    }
    return base.api<T>(host, endpoint, path, fields, signal);
  };
  await assert.rejects(searchEpics(input, settings, api));
  const result = await searchEpics(input, settings, api);
  assert.equal(result.epics.length, 1);
});

test("a changed authenticated identity invalidates discovery before reusing personal filters", async () => {
  let username = "alice";
  const { api, counts } = fixture(["a"], { identity: () => username });
  await searchEpics(input, settings, api);
  username = "bob";
  const result = await searchEpics(input, settings, api);
  assert.equal(result.epics.length, 1);
  assert.equal(counts.identity, 2);
  assert.equal(counts.groups, 2);
});

test("a cold first CLI complexity error recursively bisects to successful single aliases", async () => {
  const { api, counts } = fixture(["a", "b", "c", "d"], {
    batch: (query) => {
      const pages = aliases(query);
      if (pages.length > 1)
        throw new GlabError(
          "other",
          "glab failed: glab: Query has complexity of 614, which exceeds max complexity of 300",
        );
      return {
        data: {
          currentUser: { username: "alice" },
          [pages[0].alias]: groupResult(pages[0].group),
        },
      };
    },
  });
  const result = await searchEpics(input, settings, api);
  assert.deepEqual(
    result.epics.map((e) => e.groupPath),
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(result.warnings, []);
  assert.equal(counts.batches, 7);
  assert.ok(counts.max <= 4);
});

test("a single JSON alias over budget becomes a warning and keeps the other group results", async () => {
  const { api } = fixture(["good", "bad"], {
    batch: (query) => {
      const pages = aliases(query);
      if (pages.some((page) => page.group === "bad"))
        return {
          errors: [
            {
              message:
                "Query has complexity of 614, which exceeds max complexity of 300",
            },
          ],
        };
      return {
        data: {
          currentUser: { username: "alice" },
          [pages[0].alias]: groupResult("good"),
        },
      };
    },
  });
  const result = await searchEpics(input, settings, api);
  assert.deepEqual(
    result.epics.map((e) => e.groupPath),
    ["good"],
  );
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /bad.*complexity/);
});

test("single CLI aliases over budget return status ok with warnings instead of unfiltered fallback", async () => {
  const { api } = fixture(["bad"], {
    batch: () => {
      throw new GlabError(
        "complexity",
        "Query has complexity of 614, which exceeds max complexity of 300",
      );
    },
  });
  const result = await listEpics(
    { scope: "assigned_to_me", state: "all", search: "" },
    settings,
    api,
  );
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  assert.deepEqual(result.epics, []);
  assert.equal(result.personalFiltersAvailable, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /complexity/);
});

test("fresh metadata after invalidation still splits complexity errors without learned limits", async () => {
  const { api } = fixture(["a", "b"], {
    batch: (query) => {
      const pages = aliases(query);
      if (pages.length > 1)
        return {
          errors: [
            {
              message:
                "Query has complexity of 614, which exceeds max complexity of 300",
            },
          ],
        };
      return {
        data: {
          currentUser: { username: "alice" },
          [pages[0].alias]: groupResult(pages[0].group),
        },
      };
    },
  });
  const first = await searchEpics(input, settings, api);
  invalidateEpicMetadata(settings, api);
  const cold = await searchEpics(input, settings, api);
  assert.deepEqual(cold, first);
  assert.deepEqual(cold.warnings, []);
});
